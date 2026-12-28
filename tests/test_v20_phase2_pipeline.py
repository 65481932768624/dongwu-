"""Small offline tests. No model, GPU, network, or changes to the full generated dataset."""
import asyncio
import copy
import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import httpx
import yaml

from backend.app.llm.agent_prompts import PLANNER, SYNTHESIZER, PlannerPlan, Synthesis
from eval.check_leakage import run
from eval.contamination import QuestionGate, cases, normalize
from eval.run_benchmark import METRICS, Runner, benchmark, compare, metrics, profile_inputs, valid_plan, validate_targets
from train.build_sft_dataset import build, clean_seed_calls, dataset_info, quotas
from train.build_simpo_pairs import build_pairs, rejected
from train.contracts import A, B, C, D, ROOT, Contracts, audit_text, chatml, dumps

TRAIN = ROOT/"train"


class PipelineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.path = Path(cls.enterClassContext(TemporaryDirectory()))
        cls.ctx = Contracts()
        cls.train, cls.val = build(96, 32, cls.path, cls.ctx)

    def test_exact_wire_labels_and_counterfactuals(self):
        for split, rows in (("train", self.train), ("val", self.val)):
            counts = {k: sum(r["slice_type"] == k for r in rows) for k in (A, B, C, D)}
            self.assertEqual(counts, quotas(len(rows)))
            self.assertGreaterEqual(sum(r["counterfactual"] for r in rows), counts[C]*.2)
            for row in rows:
                system, prompt, completion = row["messages"]
                payload = self.ctx.validate(row, split)
                self.assertEqual(json.loads(prompt["content"]), payload)
                self.assertTrue(self.ctx.guard.filter_text(completion["content"])[1])
                if row["stage"] == "plan":
                    self.assertEqual(system["content"], PLANNER)
                    out = PlannerPlan.model_validate_json(completion["content"])
                    for call in out.calls:
                        self.ctx.registry.arguments(call.name, call.arguments)
                        self.assertGreater(self.ctx.registry.execute(call.name, call.arguments).hit_count, 0)
                    if out.action != "refuse":
                        self.assertTrue(self.ctx.guard.filter_fields(payload)[1])
                    continue
                self.assertEqual(system["content"], SYNTHESIZER)
                out = Synthesis.model_validate_json(completion["content"])
                allowed = self.ctx.whitelist(payload["evidence"], row["counterfactual"])
                _, audit = self.ctx.critic.check(audit_text(out.reply, out.decision_tradeoffs), allowed)
                self.assertEqual((audit.status, audit.issues), ("passed", []))
                if row["counterfactual"] and payload["evidence"]:
                    self.assertIn(payload["evidence"][0]["snippet"], out.reply)
        self.assertTrue(any(r["counterfactual"] and not json.loads(r["messages"][1]["content"])["evidence"]
                            for r in self.train))
        plan_rows = [(json.loads(r["messages"][1]["content"])["memory"], json.loads(r["messages"][2]["content"]))
                     for r in self.train if r["slice_type"] == B]
        self.assertTrue(any(o["action"] == "clarify" for m, o in plan_rows))
        for field in ("skipped_slots", "clarify_rounds_used"):
            self.assertTrue(any(m[field] and o["action"] == "call_tools" for m, o in plan_rows))

    def test_seed_calls_and_partition(self):
        calls = clean_seed_calls({"slot_updates": {}, "tool_calls": [
            {"name": "search_labs_hybrid", "arguments": {"top_k": 7, "private": "discard"}},
            {"name": "unknown", "arguments": {}}]}, self.ctx.registry)
        self.assertEqual(calls, [{"name": "search_labs_hybrid", "arguments": {"top_k": 5}}])
        self.assertAlmostEqual(len(self.ctx.cold)/len(self.ctx.rows), .15, places=3)
        cold = next(r for r in self.val if r["entity_ids"])
        with self.assertRaisesRegex(ValueError, "partition"):
            self.ctx.validate(cold, "train")
        fake = dict(cold, entity_ids=[])
        with self.assertRaisesRegex(ValueError, "metadata"):
            self.ctx.validate(fake, "val")
        forged = copy.deepcopy(next(r for r in self.train if r["stage"] == "synthesize" and r["entity_ids"]
                                   and not r["counterfactual"]))
        prompt = forged["messages"][1]
        payload = json.loads(prompt["content"])
        payload["evidence"][0]["snippet"] = "伪造记录"
        prompt["content"] = dumps(payload)
        with self.assertRaisesRegex(ValueError, "provenance"):
            self.ctx.validate(forged, "train")

    def test_policy_targets_and_reachable_filters(self):
        registry = self.ctx.registry
        for tab, parent, term in (("xuandiao", "exams", "选调"), ("public_exams", "exams", "公务员"),
                                  ("domestic_kaoyan", "exams", "考研"),
                                  ("postgrad_recommendation", "postgrad_recommendation", "推免")):
            raw = {"tool_calls": [{"name": "lookup_policy_clauses", "arguments": {"policy_tabs": [tab],
                                                                                 "query": "条件"}}]}
            call, = clean_seed_calls(raw, registry)
            self.assertEqual(call["arguments"]["policy_tabs"], [parent])
            self.assertIn(term, call["arguments"]["query"])
            self.assertIn("条件", call["arguments"]["query"])
            result = registry.execute(call["name"], call["arguments"])
            self.assertIn(tab, {r["policy_target_tab"] for r in result.items})
        row = copy.deepcopy(next(r for r in self.train if r["slice_type"] == A))
        label = row["messages"][-1]
        out = json.loads(label["content"])
        out["calls"] = [dict(name="search_labs_hybrid", arguments={"college": "不存在的学院"})]
        label["content"] = dumps(out)
        with self.assertRaisesRegex(ValueError, "unreachable tool"):
            self.ctx.validate(row, "train")

    def test_all_eval_targets_exist_and_child_policy_scores(self):
        rows = cases()
        self.assertEqual(len(self.ctx.registry.outlets), 306)
        validate_targets(rows, self.ctx.registry)
        for key in ("expected_outlet_ids", "expected_comp_ids", "expected_lab_ids", "expected_policy_tabs"):
            with self.assertRaises(ValueError):
                validate_targets([{**rows[0], key: ["unknown"]}], self.ctx.registry)
        with self.assertRaises(ValueError):
            validate_targets([dict(rows[0], profile={"major": "unknown"})], self.ctx.registry)
        runner = Runner("offline_hybrid", "", "")
        result = asyncio.run(runner.evaluate(next(c for c in rows if c["case_id"] == "eval_200")))
        self.assertIn("exams", result["top5"]["policy"])
        self.assertIn("public_exams", result["top5"]["policy"])
        self.assertTrue(result["hit_at_5"])
        self.assertEqual(metrics([result])["hit_at_5"], 1)

    def test_leakage_gates_and_negative_controls(self):
        def audit():
            return run(self.path, self.path/"report.json", self.ctx, release=False)
        report = audit()
        self.assertTrue(report["passed"], report["violations"][:1])
        for result in report["splits"].values():
            self.assertEqual(result["overlap_13gram_rate"], 0.0)
            self.assertLess(result["max_cosine_similarity"], .85)
        path = self.path/"soopath_sft_train.jsonl"
        original = path.read_text("utf8")
        sample = next(r for r in self.train if r["slice_type"] == A)
        for i, text in ((1, cases()[0]["query"]), (2, "月薪三万元")):
            bad = copy.deepcopy(sample)
            msg = bad["messages"][i]
            obj = json.loads(msg["content"])
            if i == 1:
                obj["message"] = text
            else:
                obj["calls"] = [dict(name="search_labs_hybrid", arguments={"query": text})]
            msg["content"] = dumps(obj)
            try:
                path.write_text(original.replace(dumps(sample), dumps(bad)), "utf8")
                result = audit()
                self.assertFalse(result["passed"])
                if i == 1:
                    self.assertGreater(result["splits"]["train"]["overlap_13gram_rate"], 0)
                else:
                    self.assertIn("unsafe assistant", [v["reason"] for v in result["violations"]])
            finally:
                path.write_text(original, "utf8")
        calib = self.path/"imatrix_calib.txt"
        original = calib.read_text("utf8")
        try:
            calib.write_text(original+chatml(self.val[0]), "utf8")
            self.assertFalse(audit()["passed"])
        finally:
            calib.write_text(original, "utf8")
        gate = QuestionGate(self.ctx.store.synonyms)
        self.assertFalse(gate.accepts(" ， ".join(cases()[0]["query"])))

    def test_short_eval_question_fails_cli_and_release_rejects_subset(self):
        strict = run(self.path, self.path/"report.json", self.ctx)
        self.assertFalse(strict["passed"])
        self.assertTrue({"release sample count", "release slice coverage", "observed cold coverage below 10%"}
                        <= {v["reason"] for v in strict["violations"]})
        query = next(c["query"] for c in cases() if c["case_id"] == "eval_234")
        self.assertLess(len(normalize(query)), 13)
        gate = QuestionGate(self.ctx.store.synonyms)
        self.assertTrue(gate.overlaps("学长，" + " ".join(query) + "请解释"))
        self.assertFalse(gate.accepts(query))
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in ("soopath_sft_val.jsonl", "imatrix_calib.txt"):
                shutil.copyfile(self.path/name, root/name)
            rows = copy.deepcopy(self.train)
            row = next(r for r in rows if r["slice_type"] == C and r["counterfactual"])
            msg = row["messages"][1]
            payload = json.loads(msg["content"])
            payload["message"] += " " + query + "请分析"
            msg["content"] = dumps(payload)
            self.ctx.validate(row, "train")
            (root/"soopath_sft_train.jsonl").write_text("".join(dumps(r)+"\n" for r in rows), "utf8")
            result = subprocess.run([sys.executable, "eval/check_leakage.py", "--allow-subset",
                                     "--data-dir", tmp, "--report", str(root/"report.json")],
                                    cwd=ROOT, capture_output=True, timeout=90)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(b"FAIL", result.stdout)
            report = json.loads((root/"report.json").read_text("utf8"))
            self.assertGreater(report["splits"]["train"]["short_question_matches"], 0)

    def test_raw_parameters_repairs_and_critic_fallback(self):
        runner = Runner("local_gguf", "mock", "http://127.0.0.1:11434/v1")
        case = cases()[0]
        call = dict(name="search_labs_hybrid", arguments={"query": "材料", "top_k": 1})
        for bad in (dict(call, extra=True), dict(call, arguments={"top_k": 99}),
                    dict(call, arguments={"extra": 1}), dict(call, arguments={"top_k": True})):
            runner.client.raw = dumps(dict(action="call_tools", calls=[bad]))
            self.assertFalse(valid_plan(runner.client, runner.registry))

        async def evaluate(args, reply):
            async def fake(url, **kwargs):
                planning = kwargs["json"]["response_format"]["json_schema"]["name"] == "plan"
                value = (dict(action="call_tools", calls=[dict(call, arguments=args)]) if planning else
                         dict(reply=reply, decision_tradeoffs=[]))
                return httpx.Response(200, request=httpx.Request("POST", url),
                                      json={"choices": [{"message": {"content": dumps(value)}}]})
            with patch("httpx.AsyncClient.post", side_effect=fake):
                return await runner.evaluate(case)

        repaired = asyncio.run(evaluate({"query": "材料", "top_k": 99}, "申请条件为991学分[E1]。"))
        fallback = asyncio.run(evaluate(call["arguments"], "申请条件为991学分，最低要求992学分[E1]。"))
        self.assertFalse(repaired["raw_tool_json_valid"])
        self.assertTrue(repaired["param_repaired"] and repaired["critic_repaired"])
        self.assertFalse(repaired["fallback"])
        self.assertTrue(fallback["raw_tool_json_valid"] and fallback["fallback"])
        self.assertFalse(fallback["critic_repaired"])
        totals = metrics([repaired, fallback])
        for key in ("raw_tool_json_valid_rate", "param_repaired_rate", "critic_repaired_rate", "full_fallback_rate"):
            self.assertEqual(totals[key], .5, key)

    def test_two_baselines_and_comparison(self):
        paths = []
        with patch("httpx.AsyncClient.send", side_effect=AssertionError("network")):
            for mode in ("legacy_rules", "offline_hybrid"):
                paths.append(self.path/f"{mode}.json")
                run_result = asyncio.run(benchmark(mode, paths[-1], limit=2))
                self.assertEqual(run_result["overall"]["count"], 2)
                self.assertTrue(set(METRICS) <= run_result["categories"]["colloquial_conflict"].keys())
        doc = self.path/"compare.md"
        compare(paths, doc)
        text = doc.read_text("utf8")
        for term in ("legacy_rules", "offline_hybrid", "Critic-SimPO", *METRICS):
            self.assertIn(term, text)
        probe = cases()[-1]
        self.assertNotIn(probe["profile"]["goals"][0], dumps(profile_inputs(probe)))

        stages = []

        async def local_reply(url, **kwargs):
            body = kwargs["json"]
            stage = body["response_format"]["json_schema"]["name"]
            stages.append(stage)
            if stage == "plan":
                output = dict(action="call_tools", calls=[dict(name="query_major_plan", arguments={})])
            else:
                self.assertTrue(json.loads(body["messages"][1]["content"])["evidence"])
                output = dict(reply="建议先按培养方案核对课程[E1]。", decision_tradeoffs=[])
            return httpx.Response(200, request=httpx.Request("POST", url),
                                  json={"choices": [{"message": {"content": dumps(output)}}]})

        with patch("httpx.AsyncClient.post", side_effect=local_reply):
            local = asyncio.run(benchmark("local_gguf", self.path/"mock.json", limit=1))
        self.assertEqual(stages, ["plan", "synthesize"])
        self.assertEqual(local["overall"]["tool_json_valid_rate"], 1)
        self.assertEqual(local["overall"]["fallback_count"], 0)

    def test_preference_pairs_and_dry_run(self):
        pairs = build_pairs(self.path, ctx=self.ctx)
        self.assertTrue(pairs)
        for pair in pairs:
            self.assertTrue(pair["sample_id"].startswith("train_"))
            self.assertEqual([m["role"] for m in pair["messages"]], ["system", "user"])
            self.assertNotEqual(pair["chosen"], pair["rejected"])
            self.assertEqual(pair["chosen"]["role"], "assistant")
        file = self.path/"soopath_simpo_train.jsonl"
        before = file.stat().st_mtime_ns
        result = subprocess.run([sys.executable, "train/build_simpo_pairs.py", "--dry-run", "--data-dir", str(self.path)],
                                cwd=ROOT, check=True, capture_output=True, timeout=90)
        self.assertIn(b"dry-run", result.stdout)
        self.assertEqual(before, file.stat().st_mtime_ns)

    def test_simpo_equivalence_and_contamination(self):
        sample = next(r for r in self.train if r["slice_type"] == A)
        payload, chosen = [json.loads(m["content"]) for m in sample["messages"][1:]]
        alt = dict(chosen)
        self.assertEqual(alt.pop("target_slot"), "goals")
        self.assertFalse(rejected(self.ctx, payload, chosen, alt, False))
        self.assertFalse(rejected(self.ctx, payload, chosen, {"action": "direct_answer"}, False))
        synth = next(r for r in self.train if r["slice_type"] == C and not r["counterfactual"])
        payload, chosen = [json.loads(m["content"]) for m in synth["messages"][1:]]
        self.assertFalse(rejected(self.ctx, payload, chosen, dict(chosen, reply=chosen["reply"]+"请核实。"), False))
        pairs = build_pairs(self.path, ctx=self.ctx)
        report = self.path/"simpo_report.json"
        clean = run(self.path, report, self.ctx, release=False)
        self.assertTrue(clean["passed"], clean["violations"])
        self.assertEqual(clean["splits"]["simpo"]["valid"], len(pairs))
        short = next(c["query"] for c in cases() if c["case_id"] == "eval_234")
        path = self.path/"adversarial.jsonl"
        for field, text in (("messages", short), ("chosen", cases()[0]["query"]), ("rejected", short),
                            ("rejected", "月薪三万元")):
            pair = copy.deepcopy(pairs[0])
            msg = pair[field][-1] if field == "messages" else pair[field]
            msg["content"] = dumps({**json.loads(msg["content"]), "extra": text})
            path.write_text(dumps(pair)+"\n", "utf8")
            bad = run(self.path, report, self.ctx, release=False, simpo_path=path)
            self.assertFalse(bad["passed"])
            if "月薪" not in text:
                self.assertGreater(bad["splits"]["simpo"]["overlapping_questions"], 0)

    def test_phase3_recipe_and_scripts(self):
        info = json.loads((TRAIN/"dataset_info.json").read_text("utf8"))
        self.assertEqual(info, dataset_info())
        sft, simpo, merge = [yaml.safe_load((TRAIN/f"{name}.yaml").read_text("utf8"))
                             for name in ("qwen25_3b_sft", "qwen25_3b_simpo", "export_merge")]
        for recipe in (sft, simpo):
            self.assertEqual(recipe["quantization_bit"], 4)
            self.assertFalse(any(recipe.get(k) for k in ("pissa_init", "use_dora", "enable_liger_kernel")))
            self.assertEqual(recipe["flash_attn"], "disabled")
            self.assertEqual(recipe["cutoff_len"], 1536)
            entry = info[recipe["dataset"]]
            self.assertEqual(entry["tags"]["role_tag"], "role")
            self.assertEqual(entry["columns"]["messages"], "messages")
        self.assertEqual(sft["loraplus_lr_ratio"], 16.0)
        self.assertEqual(sft["neftune_noise_alpha"], 5)
        self.assertFalse(sft["train_on_prompt"])
        self.assertEqual(simpo["adapter_name_or_path"], sft["output_dir"])
        self.assertEqual(simpo["pref_loss"], "simpo")
        self.assertTrue(info[simpo["dataset"]]["ranking"])
        self.assertNotIn("quantization_bit", merge)
        self.assertRegex((TRAIN/"export_gguf.ps1").read_text("utf8"), r'llama-imatrix\.exe" @\(.*--parse-special')
        for path in TRAIN.iterdir():
            if path.suffix in (".yaml", ".py", ".ps1"):
                self.assertNotRegex(path.read_text("utf8").lower(), "unsloth|agpl")
        shell = shutil.which("pwsh") or shutil.which("powershell")
        if shell:
            subprocess.run([shell, "-NoProfile", "-NonInteractive", "-Command",
                "Get-ChildItem train/*.ps1 | ForEach-Object { $errors=$null; "
                "$null=[System.Management.Automation.Language.Parser]::ParseFile($_.FullName,[ref]$null,[ref]$errors);"
                "if($errors.Count){throw $errors} }"], cwd=ROOT, check=True)
        smoke = TRAIN/"smoke_blackwell.py"
        compile(smoke.read_text("utf8"), str(smoke), "exec")


if __name__ == "__main__":
    unittest.main()
