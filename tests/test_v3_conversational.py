from datetime import date, timedelta
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.data_loader import DataLoader
from backend.app.main import create_app


ROOT = Path(__file__).resolve().parents[1]


class ConversationalUpgradeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        settings = Settings(_env_file=None, data_dir=ROOT / "data", app_llm_mode="offline", openai_api_key="")
        cls.client = cls.enterClassContext(TestClient(create_app(settings)))

    def get(self, path, **kwargs):
        response = self.client.get(f"/api/v1{path}", **kwargs)
        self.assertEqual(response.status_code, 200)
        return response.json()

    def chat(self, message, history=None):
        response = self.client.post("/api/v1/advisor/chat", json={
            "major_id": "law_2025", "grade": 1, "message": message, "history": history or [],
        })
        self.assertEqual(response.status_code, 200)
        return response.json()

    def test_catalog_coverage_and_cross_college_detail(self):
        catalog = self.get("/directions")
        self.assertEqual(catalog["total"], 60)
        self.assertEqual(len(catalog["directions"]), 60)
        self.assertEqual(len(catalog["domain_groups"]), 17)
        self.assertEqual(len(self.get("/majors")), 143)
        self.assertEqual(len(self.get("/outlets")), 306)
        labs = self.get("/labs")
        self.assertGreaterEqual(len({row["lab_id"] for row in labs}), 385)
        self.assertEqual(len({row["college"] for row in labs}), 29)
        competitions = self.get("/competitions")
        self.assertEqual(len({row["comp_id"] for row in competitions}), 175)
        self.assertEqual({row["tier"] for row in competitions}, {"T0", "T1", "T2", "T3"})
        self.assertEqual(len(self.get("/competitions/whitelist-84")["items"]), 84)
        filtered = self.get("/directions", params={"domain_group": "游戏与图形", "q": "ＯｐｅｎＧＬ"})
        self.assertEqual(filtered["total"], len(filtered["directions"]))
        self.assertEqual(filtered["directions"][0]["direction_id"], "computer_graphics_rendering")
        self.assertEqual(len(filtered["domain_groups"]), 17)
        detail = self.get("/directions/mcu_embedded_hardware")
        self.assertTrue(detail["direction"]["not_limited_to_major"])
        self.assertTrue(all(detail["direction"]["what_to_learn"][field]
                            for field in ("extracurricular_core", "campus_foundations", "advanced_topics")))
        self.assertEqual(len(detail["direction"]["what_to_do"]), 3)
        self.assertGreaterEqual(len({row["college"] for row in detail["matched_labs"]}), 2)
        self.assertTrue(any("电子设计" in row["name"] for row in detail["matched_competitions"]))
        self.assertTrue(detail["matched_outlets"])
        self.assertEqual(self.client.get("/api/v1/directions/not-a-direction").status_code, 404)

    def test_all_directions_are_selectable_through_chat(self):
        for row in self.get("/directions")["directions"]:
            with self.subTest(direction=row["name"]):
                result = self.chat(f"我想深入了解「{row['name']}」方向，我该学什么，大概要干什么，推荐哪些苏大课题组和比赛？")
                self.assertEqual(result["intent_mode"], "targeted_recommendation")
                self.assertEqual(result["recommended_directions"][0]["direction_id"], row["direction_id"])
                self.assertTrue(1 <= len(result["recommended_directions"]) <= 3)
                for key in ("recommended_labs", "recommended_competitions"):
                    self.assertTrue(3 <= len(result[key]) <= 5, key)
                self.assertTrue(result["follow_up_questions"])
                self.assertTrue(result["policy_cards"])

    def test_game_graphics_robotics_and_sensitive_follow_up(self):
        reply = self.chat("我想学 Unity 和 OpenGL 图形学，有推荐的比赛吗？")
        self.assertEqual([row["direction_id"] for row in reply["recommended_directions"]],
                         ["computer_graphics_rendering", "unity_game_dev"])
        self.assertTrue(any("游戏" in row["name"] or "数字媒体" in row["name"] for row in reply["recommended_competitions"]))
        self.assertGreaterEqual(len({row["college"] for row in reply["recommended_labs"]}), 2)
        hardware = self.chat("想做 STM32、FPGA 和 ROS 机器人")
        self.assertEqual({row["direction_id"] for row in hardware["recommended_directions"]},
                         {"mcu_embedded_hardware", "fpga_ic_design", "robotics_embodied_ai"})
        follow_up = self.chat("我目前只会 Python，应该先做什么？", [
            {"role": "user", "content": "我是法学专业，想学 Unity"},
            {"role": "assistant", "content": "手机号 138-0013-8000，姓名：测试姓名，邮箱 mock@example.edu，学号 202512345678。"},
        ])
        self.assertEqual(follow_up["recommended_directions"][0]["direction_id"], "unity_game_dev")
        self.assertEqual(len(follow_up["recommended_directions"]), 1)
        self.assertFalse(follow_up["guardrail_passed"])
        serialized = json.dumps(follow_up, ensure_ascii=False)
        for fragment in ("138-0013-8000", "测试姓名", "mock@example.edu", "202512345678"):
            self.assertNotIn(fragment, serialized)

    def test_undecided_picker_representatives_and_transition(self):
        for question in ("我还没想好要干什么，帮我看看所有方向", "不知道干什么", "没有目标，随便看看", "帮我选方向"):
            with self.subTest(question=question):
                result = self.chat(question)
                self.assertEqual(result["intent_mode"], "undecided_explore_all")
                self.assertTrue(result["show_all_directions_picker"])
                self.assertEqual(len({row["domain_group"] for row in result["recommended_directions"]}), 17)
        result = self.chat("我想深入了解「机器人与具身智能」方向", [{"role": "user", "content": "我很迷茫"}])
        self.assertEqual(result["intent_mode"], "targeted_recommendation")
        self.assertFalse(result["show_all_directions_picker"])

    def test_policy_bundles_and_specific_questions(self):
        bundle = self.get("/policies")
        self.assertEqual(set(bundle["metadata"]), {
            "advancement", "all_advancement", "party_youth_league", "study_abroad", "scholarships", "entrepreneurship",
            "curriculum_credit_rules", "financial_aid", "campus_calendar",
            "military_service", "policy_decoders", "graduate_programs",
        })
        self.assertEqual(len(bundle["all_advancement"]["sections"]), 6)
        self.assertEqual(len(bundle["party_youth_league"]["party_membership"]["five_stages"]), 5)
        self.assertEqual(len(bundle["study_abroad"]["overseas_grad_tracks"]), 5)
        self.assertEqual(len(bundle["scholarships"]), 8)
        for question, tab, phrase in (
            ("研支团和行政保研有什么区别？", "postgrad_recommendation", "行政专项保研"),
            ("退役士兵考研需要什么材料？", "exams", "退役大学生士兵专项"),
            ("敬文和唐文治书院二次选拔", "all_advancement", "唐文治书院"),
            ("团推优和入党五阶段流程", "party_youth_league", "入党五阶段"),
            ("苏大交换生 CSC 港新英美澳留学", "study_abroad", "校际交换生"),
            ("海外交换的学分怎么算？", "study_abroad", "学分转换"),
            ("军队文职和西部计划、三支一扶", "exams", "军队文职"),
            ("班长和团支书志愿工作如何选择？", "student_work_and_volunteer_strategy", "班长"),
            ("综测怎么看？", "student_work_and_volunteer_strategy", "综测德育分"),
            ("国家奖学金申请条件", "scholarships", "国家奖学金"),
            ("大创双创学分政策", "entrepreneurship", "双创学分"),
        ):
            with self.subTest(question=question):
                result = self.chat(question)
                self.assertEqual(result["intent_mode"], "policy_guidance")
                self.assertIn(phrase, result["reply"])
                self.assertTrue(any(row["policy_tab"] == tab for row in result["policy_cards"]))
                self.assertTrue(result["cited_sources"])
                for row in result["cited_sources"]:
                    self.assertTrue(row["url"].startswith(("https://", "http://")))
                    self.assertTrue(row["collected_at"])

    def test_nested_policy_provenance_inherits_and_expires(self):
        with TemporaryDirectory() as root:
            policies = Path(root) / "policies"
            policies.mkdir()
            fresh = (date.today() - timedelta(days=90)).isoformat()
            expired = (date.today() - timedelta(days=91)).isoformat()
            record = {
                "collected_at": fresh,
                "party_membership": {"source_url": "https://www.suda.edu.cn/", "confidence_status": "已核实",
                                     "five_stages": [{"stage_name": "申请入党"}, {"stage_name": "培养", "collected_at": expired}]},
            }
            (policies / "party_youth_league_suda.json").write_text(json.dumps(record), encoding="utf-8")
            steps = DataLoader(Path(root)).reload().policies.party_youth_league["party_membership"]["five_stages"]
        self.assertEqual(steps[0]["source_url"], "https://www.suda.edu.cn/")
        self.assertEqual(steps[0]["confidence_status"], "已核实")
        self.assertFalse(steps[0]["stale_warning"])
        self.assertTrue(steps[1]["stale_warning"])
