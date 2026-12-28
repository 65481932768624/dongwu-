"""Fail closed on contamination, cross-split entities, unsafe or unaudited turns."""
import argparse
from collections import Counter
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from eval.contamination import MAX_COSINE, QuestionGate, grams, normalize
from train.build_sft_dataset import quotas
from train.build_simpo_pairs import rejected
from train.contracts import C, D, GENERATED, Contracts, chatml, dumps, questions, require

RELEASE_SIZES = {"train": 3600, "val": 300, "calib": 160, "simpo": 800}


def strings(value):
    if isinstance(value, dict):
        for item in value.values():
            yield from strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from strings(item)
    elif isinstance(value, str) and value:
        yield value


def check(data_dir, ctx, *, release=True, simpo_path=None):
    gate = QuestionGate(ctx.store.synonyms)
    seen, ids = set(), set()
    entities = {"train": set(), "val": set()}
    eligible, training = {}, {}
    violations = []
    report = {"passed": False, "mode": "release" if release else "subset",
              "eval_size": 300, "splits": {}, "violations": violations}

    def fail(split, n, reason):
        # Never echo contaminated text, invalid tool arguments or validation exceptions.
        violations.append(dict(split=split, line=n, reason=reason))

    def scan(split, texts):
        overlap = short = long = 0
        maximum = 0.0
        for text in texts:
            matched, cosine = gate.score(text)
            maximum = max(maximum, cosine)
            if matched:
                q = normalize(text)
                overlap += 1
                short += any(s in q for s in gate.short)
                long += any(g in gate.forbidden for g in grams(q, 13))
        if not texts or overlap or maximum >= MAX_COSINE:
            fail(split, 0, "question overlap or cosine")
        return dict(questions=len(texts), overlapping_questions=overlap, short_question_matches=short,
                    overlap_13gram_rate=long/max(1, len(texts)),
                    max_cosine_similarity=maximum)

    for split in entities:
        texts, slices, cf, valid, total = [], Counter(), 0, 0, 0
        path = data_dir/f"soopath_sft_{split}.jsonl"
        with path.open(encoding="utf8") as f:
            for total, line in enumerate(f, 1):
                try:
                    row = json.loads(line)
                    payload = json.loads(row["messages"][1]["content"])
                    texts.extend(questions(payload))
                    ctx.validate(row, split)
                    require(not gate.overlaps(chatml(row)), "Eval overlap in ChatML")
                    q = normalize(payload["message"])
                    require(q and q not in seen, "duplicate question")
                    require(row["sample_id"].startswith(split+"_") and row["sample_id"] not in ids, "sample ID")
                    seen.add(q)
                    ids.add(row["sample_id"])
                    entities[split].update(row["entity_ids"])
                    slices[row["slice_type"]] += 1
                    cf += int(row["counterfactual"])
                    if split == "train":
                        training[row["sample_id"]] = row
                        if row["slice_type"] != D and not row["counterfactual"]:
                            eligible[chatml(row)] = (questions(payload), row["stage"])
                    valid += 1
                except (ValueError, IndexError, TypeError, KeyError, AttributeError, OverflowError, RecursionError) as exc:
                    reason = str(exc) if type(exc) is ValueError and len(str(exc)) < 48 else "invalid record"
                    fail(split, total, reason)
        if not total or not slices[C] or 5*cf < slices[C]:
            fail(split, 0, "counterfactual coverage")
        if release:
            size = RELEASE_SIZES[split]
            if total != size:
                fail(split, 0, "release sample count")
            if any(slices[k] < minimum for k, minimum in quotas(size).items()):
                fail(split, 0, "release slice coverage")
        report["splits"][split] = dict(samples=total, valid=valid, slices=dict(slices),
                                       counterfactual=cf, **scan(split, texts))

    # Exact ChatML membership proves the entire calibration turn, including evidence,
    # came from Train. Reject any extra bytes, spliced responses or repeated turns.
    corpus = (data_dir/"imatrix_calib.txt").read_text("utf8")
    turns = re.split(r"(?=<\|im_start\|>system\n)", corpus)
    texts, stages, used = [], set(), set()
    for i, turn in enumerate(turns, 1):
        if i == 1 and not turn:
            continue
        if turn not in eligible or turn in used:
            fail("calib", i, "not a unique Train turn")
            texts.append(turn)
            continue
        qs, stage = eligible[turn]
        stages.add(stage)
        used.add(turn)
        texts.extend(qs)
    if (stages != {s for _, s in eligible.values()} or (len(eligible) >= 120 and not 120 <= len(used) <= 180)
            or (release and len(used) != RELEASE_SIZES["calib"])):
        fail("calib", 0, "calibration coverage")
    report["splits"]["calib"] = dict(samples=len(used), stages=sorted(stages), **scan("calib", texts))

    path = simpo_path or data_dir/"soopath_simpo_train.jsonl"
    if simpo_path is not None or path.exists():
        texts, used, total = [], set(), 0
        with path.open(encoding="utf8") as f:
            for total, line in enumerate(f, 1):
                try:
                    pair = json.loads(line)
                    require(set(pair) == {"sample_id", "messages", "chosen", "rejected"}, "pair fields")
                    source = training[pair["sample_id"]]
                    # Scan both the entire pair and its decoded fields. Extra context must
                    # never dilute the cosine of a copied question in an individual field.
                    texts.append(dumps(pair))
                    for message in [*pair["messages"], pair["chosen"], pair["rejected"]]:
                        content = message["content"]
                        texts.append(content)
                        if message["role"] != "system":
                            texts.extend(strings(json.loads(content)))
                    require(pair["sample_id"] not in used and pair["messages"] == source["messages"][:-1]
                            and pair["chosen"] == source["messages"][-1], "invalid Train provenance")
                    negative = pair["rejected"]
                    require(set(negative) == {"role", "content"} and negative["role"] == "assistant", "rejected role")
                    payload = json.loads(pair["messages"][1]["content"])
                    chosen = json.loads(pair["chosen"]["content"])
                    draft = json.loads(negative["content"])
                    require(ctx.guard.filter_text(negative["content"])[1] and
                            rejected(ctx, payload, chosen, draft, source["counterfactual"]), "unsafe or valid negative")
                    used.add(pair["sample_id"])
                except (ValueError, TypeError, IndexError, KeyError, AttributeError, OverflowError, RecursionError):
                    fail("simpo", total, "invalid preference pair")
        if not total or (release and total != RELEASE_SIZES["simpo"]):
            fail("simpo", 0, "preference pair count")
        report["splits"]["simpo"] = dict(samples=total, valid=len(used), **scan("simpo", texts))

    train, val = entities["train"], entities["val"]
    if (not train or not val or train & val or train & ctx.cold or not val <= ctx.cold or
            abs(len(ctx.cold)/len(ctx.rows)-.15) > .001):
        fail("entities", 0, "invalid cold split")
    if release and len(val & ctx.cold) < .10 * len(ctx.rows):
        fail("entities", 0, "observed cold coverage below 10%")
    report["entity_holdout"] = dict(catalog=len(ctx.rows), reserved=len(ctx.cold),
        reserved_ratio=len(ctx.cold)/len(ctx.rows), train=len(train), val=len(val),
        observed_cold_catalog_ratio=len(val & ctx.cold)/len(ctx.rows),
        observed_val_ratio=len(val)/max(1, len(train | val)), overlap=len(train & val))
    report["passed"] = not violations
    return report


def run(data_dir=GENERATED, report=ROOT/"eval/leakage_report.json", ctx=None, *, release=True, simpo_path=None):
    try:
        result = check(data_dir, ctx or Contracts(), release=release, simpo_path=simpo_path)
    except (OSError, ValueError, TypeError, KeyError, AttributeError, RecursionError) as exc:
        result = {"passed": False, "violations": [{"reason": type(exc).__name__}]}
    report.parent.mkdir(parents=True, exist_ok=True)
    report.write_text(json.dumps(result, ensure_ascii=False, indent=2)+"\n", "utf8", newline="\n")
    print("PASS" if result["passed"] else "FAIL", report, result.get("entity_holdout"), result["violations"][:3])
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=GENERATED)
    parser.add_argument("--report", type=Path, default=ROOT/"eval/leakage_report.json")
    parser.add_argument("--simpo-path", type=Path, help="Check this preference file instead of the default sibling")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--release", action="store_true", default=True, help="Enforce full counts and cold coverage (default)")
    mode.add_argument("--allow-subset", dest="release", action="store_false", help="Small test fixtures only")
    sys.exit(0 if run(**vars(parser.parse_args()))["passed"] else 1)
