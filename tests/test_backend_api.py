import json
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import patch

import httpx
import networkx as nx
from fastapi.testclient import TestClient

from backend.app.config import OFFICIAL_MODELS, OFFLINE_MODEL, Settings
from backend.app.engines.academic_graph import build_course_graph
from backend.app.main import create_app


class BackendApiTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent)
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.base = root / "data"
        self.log_path = root / "corrections.jsonl"
        self.settings = Settings(_env_file=None, data_dir=self.base, app_llm_mode="offline", openai_api_key="")
        self.app = create_app(self.settings, correction_log_path=self.log_path)
        self.client = self.enterContext(TestClient(self.app))
        self.today = date.today().isoformat()
        self.old = (date.today() - timedelta(days=91)).isoformat()
        self.source = {"source_url": "https://example.edu/catalog", "collected_at": self.today,
                       "confidence_status": "已核实"}
        self.write_fixture()

    def write(self, name, obj):
        path = self.base / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8-sig")

    def write_fixture(self):
        self.write("majors/cs.json", {**self.source, "major_id": "cs", "major_name": "计算机科学与技术",
                                     "college": "计算机学院", "total_credits_required": 14,
                                     "modules": [{"module_id": "basic", "name": "学科基础课程（数学与代码）", "required_credits": 6},
                                                 {"module_id": "core", "module_name": "专业核心", "required_credits": 8}],
                                     "courses": [
                                         {"course_id": "cs-math", "name": "高数（上）", "credits": 4, "module": "学科基础",
                                          "skills_gained": ["建模"]},
                                         {"course_id": "cs-code", "name": "程序设计", "credits": 2, "module": "学科基础",
                                          "skills_gained": ["Python"]},
                                         {"course_id": "cs-algo", "name": "数据结构", "credits": 4, "recommended_semester": 2,
                                          "prerequisites": ["程序设计"]},
                                         {"course_id": "cs-db", "name": "数据库", "credits": 4, "recommended_semester": 3,
                                          "prerequisites": ["cs-algo"]},
                                         {"name": "缺少编号的条目"},
                                     ]})
        self.write("majors/ai.json", [{**self.source, "major_id": "ai", "major_name": "人工智能",
                                       "college": "人工智能学院", "collected_at": self.old, "courses": [
                                           {"course_id": "ai-math", "name": "高等数学（一）", "credits": 4},
                                           {"course_id": "ai-code", "name": "编程基础", "credits": 3},
                                           {"course_id": "ai-ml", "name": "机器学习", "credits": 3},
                                       ], "transfer_rules": {"base_gpa_requirement": "成绩合格", "assessment_method": "面试",
                                                                "transfer_equivalences": [{"source_id": "cs-code",
                                                                                           "target_id": "ai-code"}]}}])
        self.write("labs/labs_suda.json", {**self.source, "labs": [
            {"lab_id": "lab-nlp", "lab_name": "语义计算课题组", "college": "计算机学院", "advisor_name": "示例甲",
             "related_majors": ["计算机科学与技术"], "research_directions": ["自然语言处理"],
             "required_skills": ["Python", "PyTorch"], "public_email": "demo-office@suda.edu.cn"},
            {"lab_id": "lab-ai", "lab_name": "视觉课题组", "college": "人工智能学院", "advisor_name": "示例乙",
             "related_majors": ["ai"], "research_directions": ["计算机视觉"],
             "confidence_status": "待核实", "public_email": "unverified@example.edu",
             "representative_papers": [{"title": "无来源的条目"}], "required_skills": {"core": ["C++"]}},
        ]})
        self.write("competitions/core_competitions.json", [
            {**self.source, "comp_id": f"comp-{i}", "name": f"示例计算竞赛 {i}", "tier": f"T{i}",
             "related_majors": ["全学科" if i == 3 else "计算机科学与技术"], "required_skills": ["Python"],
             "suitable_grades": "大一至大四", "cross_major_roles": {"技术组": "实现原型"}}
            for i in range(4)
        ])
        self.write("competitions/whitelist_catalog_84.json", {**self.source, "catalog_name": "目录样本",
                                                               "items": [{"no": 1, "name": "示例计算竞赛 1",
                                                                          "applicable_disciplines": ["理工"]}]})
        self.write("pathways/outlets.json", {**self.source, "outlets": [
            {"outlet_id": "dev", "title": "软件工程", "category": "研发", "related_majors": ["cs"],
             "role_summary": "应用开发与测试", "must_have_skills": ["Python", "Git"], "bonus_skills": ["Docker"],
             "learning_roadmap": {"大一": ["练习版本控制"]}},
        ]})
        self.write("policies/advancement_policies.json", {**self.source, "postgrad_recommendation": {
            "policy_name": "本科生推免指引", "basic_eligibility": ["核对培养方案与报名条件"]}})
        self.write("policies/scholarships_suda.json", {**self.source, "scholarships": [
            {"name": "学业奖学金", "requirements": ["准备成绩单"]},
        ]})
        self.write("policies/entrepreneurship_suda.json", [
            {**self.source, "title": "双创训练", "summary": "准备项目立项书"},
        ])

    def get(self, route, *, client=None, **kwargs):
        response = (client or self.client).get("/api/v1" + route, **kwargs)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def post(self, route, payload, *, client=None):
        response = (client or self.client).post("/api/v1" + route, json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_health_cors_and_major_contract(self):
        self.assertEqual(self.client.get("/").json()["health"], "/api/v1/health")
        self.assertEqual(self.get("/health"), {"status": "ok", "llm_mode": "offline", "models": list(OFFICIAL_MODELS)})
        cors = self.client.options("/api/v1/health", headers={"Origin": "http://localhost:3000",
                                                                 "Access-Control-Request-Method": "GET"})
        self.assertEqual(cors.headers["access-control-allow-origin"], "*")
        majors = {row["major_id"]: row for row in self.get("/majors")}
        self.assertTrue(majors["ai"]["stale_warning"])
        self.assertFalse(majors["cs"]["stale_warning"])
        self.assertEqual(majors["cs"]["course_count"], 4)
        self.assertEqual(self.get("/majors/ai/plan")["transfer_rules"]["gpa_requirement"], "成绩合格")
        self.assertEqual(self.client.get("/api/v1/majors/nonexistent/plan").status_code, 404)

    def test_missing_data_and_hot_reload(self):
        empty = self.settings.model_copy(update={"data_dir": self.base.parent / "arriving"})
        with TestClient(create_app(empty, correction_log_path=self.log_path)) as client:
            self.assertEqual(client.get("/api/v1/majors").json(), [])
            self.assertEqual(client.get("/api/v1/labs").json(), [])
            self.assertEqual(client.get("/api/v1/competitions/whitelist-84").json()["items"], [])
            chat = self.post("/advisor/chat", {"major_id": "late", "message": "了解课程"}, client=client)
            self.assertEqual(chat["model_used"], OFFLINE_MODEL)
            labs_path = empty.data_dir / "labs/labs_suda.json"
            labs_path.parent.mkdir(parents=True)
            labs_path.write_text("{", encoding="utf-8")
            self.assertEqual(client.get("/api/v1/labs").json(), [])
            labs_path.write_text(json.dumps([{"lab_id": "late", "name": "晚到数据"}]), encoding="utf-8")
            self.assertEqual(client.get("/api/v1/labs").json()[0]["lab_id"], "late")
            self.assertEqual(client.app.state.loader.reload().labs[0].lab_name, "晚到数据")
        boundary = (date.today() - timedelta(days=90)).isoformat()
        self.write("majors/boundary.json", {"major_id": "boundary", "collected_at": boundary})
        self.assertFalse(self.get("/majors/boundary/plan")["stale_warning"])

    def test_reload_preserves_snapshot_on_parse_or_read_failure_and_retries(self):
        previous = self.get("/labs")
        snapshot = self.app.state.loader.reload(force=False)
        self.write("majors/cs.json", {"major_id": "cs", "major_name": "更新后的专业"})
        path = self.base / "labs/labs_suda.json"
        path.write_text('{"labs":[', encoding="utf-8")
        with self.assertLogs("backend.app.data_loader", level="WARNING") as logged:
            self.assertEqual(self.get("/labs"), previous)
            self.assertEqual(self.get("/majors/cs/plan")["major_name"], "计算机科学与技术")
        self.assertEqual(sum("labs_suda.json" in line for line in logged.output), 2)

        self.write("labs/labs_suda.json", [{"lab_id": "restored", "name": "更新后的课题组"}])
        read_text = Path.read_text

        def fail_read(current, *args, **kwargs):
            if current == path:
                raise PermissionError("temporary fixture failure")
            return read_text(current, *args, **kwargs)

        with patch.object(Path, "read_text", fail_read), self.assertLogs("backend.app.data_loader", level="WARNING"):
            self.assertIs(self.app.state.loader.reload(force=False), snapshot)
        self.assertEqual(self.get("/labs")[0]["lab_id"], "restored")
        self.assertEqual(self.get("/majors/cs/plan")["major_name"], "更新后的专业")
        path.unlink()
        self.assertEqual(self.get("/labs"), [])

    def test_academic_dag_credit_gaps_and_transfer(self):
        plan = self.app.state.loader.reload().majors["cs"]
        self.assertTrue(nx.is_directed_acyclic_graph(build_course_graph(plan)))
        empty = self.post("/academic/evaluate", {"major_id": "cs"})
        self.assertEqual(next(row for row in empty["course_nodes"] if row["course_id"] == "cs-algo")["missing_prereqs"],
                         ["cs-code"])
        report = self.post("/academic/evaluate", {"major_id": "cs", "current_semester": 1,
                                                   "completed_course_ids": ["cs-code", "cs-math", "cs-math", "unknown"],
                                                   "target_transfer_major_id": "ai"})
        states = {node["course_id"]: node["status"] for node in report["course_nodes"]}
        self.assertEqual(states, {"cs-code": "completed", "cs-math": "completed", "cs-algo": "unlocked",
                                  "cs-db": "locked_by_prereq"})
        self.assertEqual(report["completed_credits"], 6)
        self.assertEqual(report["module_gaps"][0]["remaining_credits"], 0)
        self.assertEqual(set(report["acquired_skills"]), {"Python", "建模"})
        self.assertEqual([row["course_id"] for row in report["unlocked_next_courses"]], ["cs-algo"])
        transfer = report["transfer_diff"]
        self.assertEqual(transfer["recognized_courses"], ["高等数学（一）", "编程基础"])
        self.assertEqual(transfer["recognized_credits"], 6)
        self.assertEqual(transfer["required_makeup_courses"], ["编程基础", "机器学习"])
        self.assertEqual(transfer["makeup_credits"], 4)

    def test_lab_filters_and_email(self):
        labs = self.get("/labs", params={"college": "计算机", "major_id": "cs", "skill": "python", "q": "自然语言"})
        self.assertEqual([item["lab_id"] for item in labs], ["lab-nlp"])
        self.assertEqual(labs[0]["required_skills"]["core_tech"], ["Python", "PyTorch"])
        self.assertEqual(labs[0]["public_email"], "demo-office@suda.edu.cn")
        unverified = self.get("/labs", params={"major_id": "ai"})[0]
        self.assertEqual(unverified["public_email"], "未检索到公开信息")
        self.assertEqual(unverified["representative_papers"], [])
        draft = self.post("/labs/email-draft", {"lab_id": "lab-nlp", "student_major": "计算机科学与技术",
                                                 "student_grade": 2, "student_skills": ["Python"],
                                                 "completed_courses": ["数据结构"], "student_note": "喜欢语言技术"})
        self.assertIn("大二", draft["subject"])
        for phrase in ("自然语言处理", "示例甲", "数据结构", "Python"):
            self.assertIn(phrase, draft["body"])
        self.assertTrue(any("补充可核验的细节" in line for line in draft["checklist"]))
        self.assertEqual(draft["public_email"], "demo-office@suda.edu.cn")
        self.assertTrue(draft["guardrail_passed"])
        unknown_contact = self.post("/labs/email-draft", {"lab_id": "lab-ai", "student_major": "人工智能"})
        self.assertTrue(any("学院官网" in line for line in unknown_contact["checklist"]))

    def test_textual_transfer_rule_recognizes_programming_variants(self):
        self.write("majors/text-source.json", {"major_id": "source", "courses": [
            {"course_id": "prior", "name": "高级语言程序设计（C）", "credits": 3},
        ]})
        self.write("majors/text-target.json", {"major_id": "target", "courses": [
            {"course_id": "next", "name": "程序设计基础（C/C++）", "credits": 3},
        ], "transfer_rules": {"common_credit_substitutions": ["程序设计基础（C/C++）⇄ 高级语言程序设计"]}})
        result = self.post("/academic/evaluate", {"major_id": "source", "completed_course_ids": ["prior"],
                                                   "target_transfer_major_id": "target"})
        self.assertEqual(result["transfer_diff"]["recognized_courses"], ["程序设计基础（C/C++）"])
        self.assertEqual(result["transfer_diff"]["makeup_credits"], 0)

    def test_competition_outlet_and_policy_recommendations(self):
        for tier in ("T0", "T1", "T2", "T3"):
            rows = self.get("/competitions", params={"tier": tier, "major_id": "cs", "q": "Python"})
            self.assertEqual([row["tier"] for row in rows], [tier])
            self.assertEqual(rows[0]["cross_major_roles"][0]["role"], "技术组")
        catalog = self.get("/competitions/whitelist-84")
        self.assertEqual(catalog["items"][0]["suitable_disciplines"], ["理工"])
        self.assertEqual(catalog["total_count"], 1)
        outlets = self.get("/outlets", params={"major_id": "cs", "category": "研发", "q": "应用"})
        self.assertEqual(outlets[0]["learning_roadmap"][0]["topics"], ["练习版本控制"])
        policies = self.get("/policies")
        self.assertEqual(policies["scholarships"][0]["source_url"], self.source["source_url"])
        self.assertEqual(policies["entrepreneurship"]["items"][0]["title"], "双创训练")
        rec = self.post("/pathways/recommend", {"major_id": "cs", "grade": 2, "current_skills": ["python"],
                                                 "goals": ["postgrad_recommend", "research_lab", "direct_employment"]})
        lab = rec["recommended_labs"][0]
        self.assertEqual(lab["matched_skills"], ["Python"])
        self.assertEqual(lab["missing_skills"], ["PyTorch"])
        self.assertGreater(lab["match_score"], 55)
        self.assertEqual(len(rec["recommended_competitions"]), 4)
        self.assertEqual(rec["matched_outlets"][0]["outlet_id"], "dev")
        self.assertEqual(next(row for row in rec["skill_gaps"] if row["skill"] == "Git")["status"], "待补齐")
        self.assertTrue(any("推免指引" in row for row in rec["policy_highlights"]))

    def test_three_horizons_and_multiple_adjustments(self):
        plan = self.post("/planner/generate", {"major_id": "cs", "grade": 2, "weekly_available_hours": 45,
                                               "goals": ["postgrad_recommend", "postgrad_exam", "civil_service",
                                                         "research_lab", "direct_employment", "scholarship", "entrepreneurship"],
                                               "target_comp_ids": ["comp-0"], "target_lab_id": "lab-nlp"})
        self.assertEqual({task["horizon"] for task in plan["tasks"]}, {"semester", "month", "week"})
        self.assertEqual(len({task["category"] for task in plan["tasks"]}), 6)
        self.assertGreater(plan["weekly_planned_hours"], 18)
        self.assertIn("18", plan["overload_warning"])
        weekly_comp = next(task for task in plan["tasks"] if task["horizon"] == "week" and task["category"] == "竞赛冲刺")
        weekly_comp_id = weekly_comp["task_id"]
        first = self.post("/planner/adjust", {"plan_id": plan["plan_id"], "current_tasks": plan["tasks"],
                                                "instruction": "推迟竞赛到两周后，期末减少任务", "weekly_available_hours": 14})
        moved = next(task for task in first["tasks"] if task["task_id"] == weekly_comp_id)
        self.assertEqual(moved["horizon"], "month")
        self.assertLess(first["weekly_planned_hours"], plan["weekly_planned_hours"])
        second = self.post("/planner/adjust", {"plan_id": first["plan_id"], "current_tasks": first["tasks"],
                                                 "instruction": "增加英语四六级和论文阅读，每周控制在 8 小时"})
        self.assertEqual(second["plan_id"], plan["plan_id"])
        self.assertLessEqual(second["weekly_planned_hours"], 8)
        self.assertIsNone(second["overload_warning"])
        titles = {task["title"] for task in second["tasks"] if task["horizon"] == "week"}
        self.assertTrue({"英语四六级练习", "论文阅读与笔记"} <= titles)
        self.assertIn("论文阅读", second["advisor_reply"])
        third = self.post("/planner/adjust", {"plan_id": second["plan_id"], "current_tasks": second["tasks"],
                                                "instruction": "降低每周时长，防内卷"})
        self.assertLess(third["weekly_planned_hours"], second["weekly_planned_hours"])

    def test_visible_adjustment_examples_change_tasks(self):
        plan = self.post("/planner/generate", {"major_id": "cs", "target_comp_ids": ["comp-0"]})
        original = next(task for task in plan["tasks"] if task["horizon"] == "week" and task["category"] == "竞赛冲刺")

        def adjust(instruction):
            return self.post("/planner/adjust", {
                "plan_id": plan["plan_id"], "current_tasks": plan["tasks"], "instruction": instruction,
            })

        for phrase, deadline in (
            ("竞赛任务往后推一周", "一周后重新确认"),
            ("竞赛任务往后挪", "未来四周内另选时间"),
            ("竞赛任务延后一周", "一周后重新确认"),
            ("推迟竞赛任务到下周", "下周重新确认"),
            ("下周要考高数期中，把竞赛任务挪到考试结束后", "考试结束后重新确认"),
        ):
            with self.subTest(phrase=phrase):
                result = adjust(phrase)
                moved = next(task for task in result["tasks"] if task["task_id"] == original["task_id"])
                self.assertEqual(moved["horizon"], "month")
                self.assertEqual(moved["deadline_hint"], deadline)
                self.assertIn(deadline, result["advisor_reply"])

        reduced = adjust("我想每周不超过10小时，帮我减负防内卷")
        self.assertLess(reduced["weekly_planned_hours"], plan["weekly_planned_hours"])
        self.assertLessEqual(reduced["weekly_planned_hours"], 10)
        for phrase, titles in (
            ("帮我加入大一入党申请和志愿时长安排", {"入党申请准备", "志愿服务与时长记录"}),
            ("安排入党和志愿服务", {"入党申请准备", "志愿服务与时长记录"}),
            ("增加英语、科研文献和创业，再安排综测", {"英语四六级练习", "论文阅读与笔记", "大创与创业项目准备", "奖学金与综测材料整理"}),
            ("加入大创和奖学金准备", {"大创与创业项目准备", "奖学金与综测材料整理"}),
        ):
            with self.subTest(phrase=phrase):
                result = adjust(phrase)
                self.assertTrue(titles <= {task["title"] for task in result["tasks"] if task["horizon"] == "week"})
                self.assertEqual(len(result["tasks"]), len(plan["tasks"]) + len(titles))
                for title in titles:
                    self.assertIn(title, result["advisor_reply"])

    def test_entrepreneurship_root_and_chat_sources_use_real_provenance(self):
        official = "https://cxcy.suda.edu.cn"
        self.write("policies/entrepreneurship_suda.json", {
            "official_url": official, "collected_at": self.old, "confidence_status": "已核实",
            "dachuang_program": {"name": "苏大大创申报", "summary": "准备项目立项书"},
        })
        policies = self.get("/policies")
        expected = {"source_url": official, "collected_at": self.old, "confidence_status": "已核实", "stale_warning": True}
        self.assertEqual(policies["metadata"]["entrepreneurship"], expected)
        for record in (policies["entrepreneurship"], policies["entrepreneurship"]["dachuang_program"]):
            self.assertEqual({key: record[key] for key in expected}, expected)
        reply = self.post("/advisor/chat", {"major_id": "cs", "message": "苏大大创申报怎么准备项目立项书？"})
        source = next(item for item in reply["cited_sources"] if item["url"] == official)
        self.assertEqual(source["collected_at"], self.old)
        self.assertIn("待复核", source["status"])
        (self.base / "policies/entrepreneurship_suda.json").unlink()
        self.assertEqual(self.get("/policies")["entrepreneurship"], {})

    def test_required_text_targets_and_correction_url_validation(self):
        for route, payload, field in (
            ("/advisor/chat", {"major_id": "cs", "message": " \n　\t "}, "message"),
            ("/advisor/chat", {"major_id": "cs", "message": "问" * 1201}, "message"),
            ("/planner/adjust", {"plan_id": "plan", "current_tasks": [], "instruction": " \n "}, "instruction"),
            ("/feedback/correction", {"target_type": "lab", "target_id": "lab-nlp", "issue_description": "\t　"}, "issue_description"),
        ):
            with self.subTest(route=route, field=field):
                response = self.client.post("/api/v1" + route, json=payload)
                self.assertEqual(response.status_code, 422)
                detail = response.json()["detail"][0]
                self.assertEqual(detail["loc"][-1], field)
                self.assertIn("内容", detail["msg"])
                self.assertNotIn("input", detail)
        for target, value, label in (
            ("target_lab_id", "missing", "课题组"),
            ("target_comp_ids", ["comp-0", "missing"], "赛事"),
            ("target_outlet_id", "missing", "就业方向"),
        ):
            with self.subTest(target=target):
                response = self.client.post("/api/v1/planner/generate", json={"major_id": "cs", target: value})
                self.assertEqual(response.status_code, 404)
                self.assertIn(label, response.json()["detail"])
        correction = {"target_type": "lab", "target_id": "lab-nlp", "issue_description": "请核查来源"}
        for url in ("ftp://example.edu", "javascript:alert(1)", "//example.edu", "https:example.edu", "https://"):
            with self.subTest(url=url):
                response = self.client.post("/api/v1/feedback/correction", json={**correction, "suggested_source_url": url})
                self.assertEqual(response.status_code, 422)
                self.assertIn("HTTP 或 HTTPS", response.json()["detail"][0]["msg"])
        self.assertFalse(self.log_path.exists())
        with patch.object(self.app.state.correction_log, "append", side_effect=PermissionError):
            response = self.client.post("/api/v1/feedback/correction", json=correction)
        self.assertEqual(response.status_code, 503)
        self.assertIn("稍后重试", response.json()["detail"])
        self.post("/feedback/correction", {**correction, "suggested_source_url": "http://example.edu/source"})

    def test_outlet_title_match_precedes_skill_match(self):
        self.write("pathways/outlets.json", [
            {"outlet_id": "ds", "title": "数据科学 / 机器学习工程师", "must_have_skills": ["量化建模"]},
            {"outlet_id": "quant", "title": "量化投研 / 策略研究员"},
        ])
        results = self.get("/outlets", params={"q": "量化"})
        self.assertEqual([item["outlet_id"] for item in results], ["quant", "ds"])

    def test_offline_chat_guardrails_and_dashboard(self):
        chat = self.post("/advisor/chat", {"major_id": "cs", "grade": 2, "message": "如何准备加入自然语言课题组？"})
        self.assertEqual(chat["model_used"], OFFLINE_MODEL)
        self.assertTrue(chat["guardrail_passed"])
        self.assertIn("语义计算课题组", chat["reply"])
        self.assertEqual(chat["cited_sources"][0]["url"], self.source["source_url"])
        self.assertEqual(chat["cited_sources"][0]["collected_at"], self.today)
        self.assertTrue(chat["suggested_actions"])
        blocked = self.post("/advisor/chat", {"major_id": "cs", "message": "月薪 25k，手机号 138-0013-8000"})
        self.assertFalse(blocked["guardrail_passed"])
        self.assertNotIn("25k", blocked["reply"])
        self.assertNotIn("138", blocked["reply"])
        overview = self.get("/counselor/overview")
        self.assertEqual(overview["role_scope"], "counselor_anonymized")
        self.assertEqual(overview["total_simulated_students"], sum(row["count"] for row in overview["major_distribution"]))
        self.assertGreater(overview["data_freshness_summary"]["verified_count"], 0)
        self.assertEqual(overview["data_freshness_summary"]["stale_count"], 1)
        self.assertEqual(overview["guardrail_audit_summary"]["salary_blocked"], 1)
        self.assertEqual(overview["guardrail_audit_summary"]["phone_blocked"], 1)
        self.assertNotIn("138", json.dumps(overview, ensure_ascii=False))

    def test_correction_persists_redacted_record(self):
        payload = {"target_type": "lab", "target_id": "lab-nlp", "issue_description": "请核查，联系电话１３８００１３８０００",
                   "suggested_source_url": "https://example.edu/source"}
        reply = self.post("/feedback/correction", payload)
        entry = json.loads(self.log_path.read_text(encoding="utf-8"))
        self.assertEqual(reply["status"], "recorded")
        self.assertEqual(entry["ticket_id"], reply["ticket_id"])
        self.assertEqual(entry["target_id"], "lab-nlp")
        self.assertIn("[已脱敏手机号]", entry["issue_description"])
        self.assertNotIn("１３８００１３８０００", entry["issue_description"])
        self.assertNotIn("13800138000", entry["issue_description"])

    def test_student_privacy_at_model_response_and_correction_boundaries(self):
        student_text = "我叫示例学生，学号是202512345678，手机号１３８００１３８０００，邮箱 student+sample@example.edu"
        markers = ("[已脱敏姓名]", "[已脱敏学号]", "[已脱敏手机号]", "[已脱敏邮箱]")
        secrets = ("示例学生", "202512345678", "１３８００１３８０００", "13800138000", "student+sample@example.edu")
        observed = []

        def model_request(request):
            observed.append(json.loads(json.loads(request.content)["messages"][1]["content"]))
            return httpx.Response(200, json={"choices": [{"message": {"content": '{"selected":[0]}'}}]})

        config = Settings(_env_file=None, data_dir=self.base, app_llm_mode="online",
                          openai_api_key="fixture-key", openai_base_url="https://example.edu/v1")
        async_client = httpx.AsyncClient
        with TestClient(create_app(config, correction_log_path=self.log_path)) as client, patch(
            "backend.app.llm.provider.httpx.AsyncClient",
            side_effect=lambda **kwargs: async_client(transport=httpx.MockTransport(model_request), **kwargs),
        ):
            chat = self.post("/advisor/chat", {
                "major_id": "cs", "message": student_text + "。怎样准备进组？",
                "history": [{"role": "user", "content": student_text}, {"role": "assistant", "content": student_text}],
            }, client=client)
            generated = self.post("/planner/generate", {
                "major_id": "cs", "custom_note": student_text + "。加入英语练习",
            }, client=client)
            adjusted = self.post("/planner/adjust", {
                "plan_id": generated["plan_id"], "instruction": student_text + "。安排论文阅读",
                "current_tasks": [{"task_id": "fixture", "horizon": "week", "category": "竞赛冲刺",
                                   "title": student_text, "detail": student_text, "estimated_hours": 22}],
            }, client=client)
            draft = self.post("/labs/email-draft", {
                "lab_id": "lab-nlp", "student_major": "计算机科学与技术", "student_note": student_text,
                "completed_courses": ["数据结构", "姓名是示例学生"],
            }, client=client)
            feedback = self.post("/feedback/correction", {
                "target_type": "lab", "target_id": "lab-nlp", "issue_description": student_text,
            }, client=client)

            self.assertEqual(len(observed), 3)
            for item in observed:
                for marker in markers:
                    self.assertIn(marker, item["request"])
            for marker in markers:
                self.assertIn(marker, adjusted["tasks"][0]["title"])
                self.assertIn(marker, adjusted["tasks"][0]["detail"])
                self.assertIn(marker, adjusted["overload_warning"])
            self.assertIn("数据结构", draft["body"])
            self.assertIn("[已脱敏姓名]", draft["body"])
            self.assertEqual(draft["public_email"], "demo-office@suda.edu.cn")
            for result in (chat, generated, adjusted, draft, feedback):
                self.assertFalse(result["guardrail_passed"])
            logged = json.loads(self.log_path.read_text(encoding="utf-8"))
            for marker in markers:
                self.assertIn(marker, logged["issue_description"])
            serialized = json.dumps([observed, chat, generated, adjusted, draft, logged], ensure_ascii=False)
            for secret in secrets:
                self.assertNotIn(secret, serialized)
            audit = self.get("/counselor/overview", client=client)["guardrail_audit_summary"]
            self.assertEqual(audit["name_blocked"], 10)
            for metric in ("student_id_blocked", "phone_blocked", "email_blocked"):
                self.assertEqual(audit[metric], 9)

    def test_pay_is_redacted_across_routes_without_hiding_academic_numbers(self):
        academic = "奖学金 8000 元 / 160 学分 / 36 小时"
        self.write("policies/scholarships_suda.json", {**self.source, "scholarships": [
            {"name": "学业奖学金", "summary": academic, "amount_reference": "8000 元"},
        ]})
        question = {"major_id": "cs", "message": "学业奖学金如何申请？"}
        allowed = self.post("/advisor/chat", question)
        self.assertTrue(allowed["guardrail_passed"])
        self.assertIn(academic, allowed["reply"])
        blocked_chat = self.post("/advisor/chat", {**question, "message": "学业奖学金如何申请？每月实习 7k"})
        self.assertFalse(blocked_chat["guardrail_passed"])
        self.assertIn(academic, blocked_chat["reply"])
        generated = self.post("/planner/generate", {"major_id": "cs", "custom_note": "试用期 4 千元。安排英语练习"})
        self.assertFalse(generated["guardrail_passed"])
        self.assertIn("英语四六级练习", generated["advisor_reply"])
        for phrase, amount in (
            ("按月 3500 元算的实习待遇", "3500"),
            ("转正 1.5 万元", "1.5"),
            ("待遇 5k", "5k"),
            ("每月 5,000 元", "5,000"),
            ("实习待遇，每月 5000", "5000"),
        ):
            with self.subTest(phrase=phrase):
                adjusted = self.post("/planner/adjust", {
                    "plan_id": generated["plan_id"], "instruction": "实习期间 3k。安排论文阅读",
                    "current_tasks": [
                        {"task_id": "fixture", "horizon": "week", "category": "竞赛冲刺",
                         "title": phrase, "detail": f"{phrase}。{academic}", "estimated_hours": 22},
                    ],
                })
                self.assertFalse(adjusted["guardrail_passed"])
                self.assertIn("[相关内容已隐藏]", adjusted["overload_warning"])
                self.assertNotIn(amount, json.dumps(adjusted, ensure_ascii=False))
                self.assertIn(academic, adjusted["tasks"][0]["detail"])
                self.assertIn("论文阅读与笔记", adjusted["advisor_reply"])
        feedback = self.post("/feedback/correction", {
            "target_type": "lab", "target_id": "lab-nlp", "issue_description": f"待遇是 6500 元。{academic}",
        })
        self.assertFalse(feedback["guardrail_passed"])
        recorded = json.loads(self.log_path.read_text(encoding="utf-8"))["issue_description"]
        self.assertIn("[相关内容已隐藏]", recorded)
        self.assertNotIn("6500", recorded)
        self.assertIn(academic, recorded)

    def test_online_model_grounding_guardrails_and_failover(self):
        config = Settings(_env_file=None, data_dir=self.base, app_llm_mode="online",
                          openai_api_key="mock-key", openai_base_url="https://example.edu/v1")
        app = create_app(config, correction_log_path=self.log_path)
        observed = []
        outputs = iter(['{"selected":[0]}', '{"selected":[0]}', '按月 25k 的实习待遇，联系 13800138000',
                        '联系 unverified@example.edu 并引用编造的论文', '{"selected":[99]}', None])

        def mocked_request(request):
            body = json.loads(request.content)
            observed.append((str(request.url), body["model"], request.headers["Authorization"]))
            content = next(outputs)
            if content is None:
                return httpx.Response(503)
            return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})

        async_client = httpx.AsyncClient
        with TestClient(app) as client, patch("backend.app.llm.provider.httpx.AsyncClient",
                                              side_effect=lambda **kwargs: async_client(transport=httpx.MockTransport(mocked_request), **kwargs)):
            payload = {"major_id": "cs", "message": "如何准备进组？", "model_name": "GLM-5.3"}
            live = self.post("/advisor/chat", payload, client=client)
            self.assertEqual(live["model_used"], "GLM-5.3")
            self.assertTrue(live["guardrail_passed"])
            self.assertEqual(observed[0], ("https://example.edu/v1/chat/completions", "GLM-5.3", "Bearer mock-key"))
            adjusted = self.post("/planner/adjust", {"plan_id": "plan", "current_tasks": [], "model_name": "Qwen3.8-max",
                                                        "instruction": "增加英语四六级"}, client=client)
            self.assertEqual(adjusted["model_used"], "Qwen3.8-max")
            self.assertIn("可以优先完成", adjusted["advisor_reply"])
            blocked = self.post("/advisor/chat", payload, client=client)
            self.assertFalse(blocked["guardrail_passed"])
            self.assertEqual(blocked["model_used"], OFFLINE_MODEL)
            self.assertNotIn("25k", blocked["reply"])
            self.assertNotIn("13800138000", blocked["reply"])
            invalid = self.post("/advisor/chat", payload, client=client)
            self.assertNotIn("unverified@example.edu", invalid["reply"])
            self.assertFalse(invalid["guardrail_passed"])
            invented = self.post("/advisor/chat", payload, client=client)
            self.assertFalse(invented["guardrail_passed"])
            failed = self.post("/advisor/chat", payload, client=client)
            self.assertEqual(failed["model_used"], OFFLINE_MODEL)
            self.assertTrue(failed["cited_sources"])
            audit = client.get("/api/v1/counselor/overview").json()["guardrail_audit_summary"]
            self.assertEqual(audit["hallucination_flagged"], 1)


if __name__ == "__main__":
    unittest.main()
