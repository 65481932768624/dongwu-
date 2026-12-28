"""Mine preference pairs from SFT Train only. Default to deterministic offline negatives."""
import argparse
import copy
import json
import os
from pathlib import Path
import random
from statistics import median
import sys

import httpx

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.app.llm.agent_prompts import PlannerPlan, Synthesis
from backend.app.llm.model_client import valid_url
from eval.contamination import QuestionGate
from train.contracts import Contracts, GENERATED, SEED, audit_text, dumps, require


def negative(chosen, i):
    """Vary tool type errors, refusal/clarification mistakes and unsupported claims."""
    draft = copy.deepcopy(chosen)
    if "reply" in draft:
        if i % 3 == 0:
            draft["reply"] += "申请条件为99学分[E1]。"
        elif i % 3 == 1:
            draft["decision_tradeoffs"][0]["evidence_ids"] = ["E99"]
        else:
            draft["reply"] = draft["reply"].replace("[E1]", "[E9]") if "[E1]" in draft["reply"] else "这项要求已经确认[E1]。"
    elif not draft["calls"]:
        draft = dict(action="call_tools", calls=[dict(name="search_labs_hybrid", arguments={"top_k": 99})],
                     target_slot="goals")
    elif i % 3 == 0:
        draft["calls"][0]["arguments"]["major_id"] = ["unknown"]
    elif i % 3 == 1:
        draft["calls"][0]["name"] = "lookup_all"
    else:
        draft["calls"][0]["arguments"]["top_k"] = 99
    return draft


def rejected(ctx, payload, chosen, draft, cf):
    if not isinstance(draft, dict) or not draft or not ctx.guard.filter_fields(draft)[1]:
        return False
    if not ctx.guard.filter_text(dumps(draft))[1]:
        return False
    schema = Synthesis if "evidence" in payload else PlannerPlan
    reference = schema.model_validate(chosen)
    try:
        candidate = schema.model_validate(draft)
        if candidate == reference:
            return False
        if isinstance(candidate, Synthesis):
            allowed = ctx.whitelist(payload["evidence"], cf)
            _, audit = ctx.critic.check(audit_text(candidate.reply, candidate.decision_tradeoffs),
                                        allowed, payload["message"])
            return audit.status != "passed" or bool(audit.issues)
        ctx.check_answer(payload, candidate.model_dump(), cf)
    except (ValueError, KeyError, TypeError, AttributeError, OverflowError):
        return True
    # Do not penalize a valid alternative phrasing or a different legitimate retrieval.
    return False


def candidate(client, base_url, model, messages):
    headers = {}
    if base_url.startswith("https://") and os.getenv("SOOPATH_SIMPO_API_KEY"):
        headers["Authorization"] = "Bearer "+os.environ["SOOPATH_SIMPO_API_KEY"]
    response = client.post(base_url.rstrip("/")+"/chat/completions", headers=headers,
                           json=dict(model=model, messages=messages, temperature=.7, max_tokens=1200,
                                     response_format={"type": "json_object"}))
    response.raise_for_status()
    raw = response.json()["choices"][0]["message"]["content"]
    try:
        return json.loads(raw) if isinstance(raw, str) and len(raw) <= 24000 else None
    except (ValueError, RecursionError):
        return None


def build_pairs(data_dir=GENERATED, limit=800, dry_run=False, base_url=None, model="soopath-qwen25-3b", ctx=None):
    require(limit > 0, "positive sample limit required")
    require(not base_url or valid_url(base_url), "expected local HTTP or HTTPS OpenAI endpoint")
    source = data_dir/"soopath_sft_train.jsonl"
    require(source.resolve() == data_dir.resolve()/source.name, "unexpected training source")
    rows = [json.loads(line) for line in source.read_text("utf8").splitlines()]
    random.Random(SEED).shuffle(rows)
    rows = rows[:min(limit, 32) if dry_run else limit]
    ctx = ctx or Contracts()
    gate = QuestionGate(ctx.store.synonyms)
    pairs, times = [], []
    with httpx.Client(timeout=60, trust_env=False) as client:
        for i, row in enumerate(rows):
            require(row["sample_id"].startswith("train_"), "only train rows are permitted")
            payload = ctx.validate(row, "train")
            messages = row["messages"]
            chosen = json.loads(messages[-1]["content"])
            cf = row["counterfactual"]
            elapsed = ctx.check_answer(payload, chosen, cf)
            if elapsed is not None:
                times.append(elapsed)
            draft = (candidate(client, base_url, model, messages[:-1])
                     if base_url and not dry_run else negative(chosen, i))
            if rejected(ctx, payload, chosen, draft, cf) and gate.accepts(dumps(draft)):
                pairs.append(dict(sample_id=row["sample_id"], messages=messages[:-1], chosen=messages[-1],
                                  rejected=dict(role="assistant", content=dumps(draft))))
    require(pairs, "No usable preference pairs")
    if not dry_run:
        dest = data_dir/"soopath_simpo_train.jsonl"
        dest.write_text("".join(dumps(pair)+"\n" for pair in pairs), "utf8", newline="\n")
    print("dry-run" if dry_run else "written", len(pairs), "pairs from", len(rows),
          "Train examples; critic median ms", round(median(times), 3) if times else "n/a")
    return pairs


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=GENERATED)
    parser.add_argument("--limit", type=int, default=800)
    parser.add_argument("--dry-run", action="store_true", help="Score up to 32 offline examples, no writes or requests")
    parser.add_argument("--base-url")
    parser.add_argument("--model", default="soopath-qwen25-3b")
    build_pairs(**vars(parser.parse_args()))
