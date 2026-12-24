import csv
import io
import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from fastapi.testclient import TestClient

from backend.app.catalog_privacy import catalog_academic_names, catalog_privacy_issues
from backend.app.config import Settings
from backend.app.engines.advisor import policy_destination
from backend.app.llm.guardrail import Guardrail, SALARY_REDACTION
from backend.app.main import create_app
from backend.app.schemas import AIImpactWarning
from scripts.validate_data import validate_policy_decoders

ROOT = Path(__file__).resolve().parents[1]
API = "/api/v1"


def xlsx_roster(student_id):
    """Build an OOXML workbook with shared headers, inline strings and a numeric ID."""
    ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    doc_rels = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    package_rels = "http://schemas.openxmlformats.org/package/2006/relationships"
    shared = ET.Element("sst", xmlns=ns)
    headers = ("学号", "姓名", "专业", "班级", "初始密码")
    for title in headers:
        item = ET.SubElement(shared, "si")
        ET.SubElement(item, "t").text = title
    sheet = ET.Element("worksheet", xmlns=ns)
    data = ET.SubElement(sheet, "sheetData")
    row = ET.SubElement(data, "row", r="1")
    for index, column in enumerate("ABCDE"):
        cell = ET.SubElement(row, "c", r=f"{column}1", t="s")
        ET.SubElement(cell, "v").text = str(index)
    row = ET.SubElement(data, "row", r="2")
    cell = ET.SubElement(row, "c", r="A2")
    ET.SubElement(cell, "v").text = student_id
    for column, value in zip("BCDE", ("模拟表格同学", "临床医学（五年制）", "模拟临医班", "xlsx-test-pass")):
        cell = ET.SubElement(row, "c", r=f"{column}2", t="inlineStr")
        ET.SubElement(ET.SubElement(cell, "is"), "t").text = value
    workbook = f'<workbook xmlns="{ns}" xmlns:r="{doc_rels}"><sheets><sheet name="Roster" sheetId="1" r:id="rId4"/></sheets></workbook>'
    rels = (f'<Relationships xmlns="{package_rels}">'
            f'<Relationship Id="rId4" Type="{doc_rels}/worksheet" Target="worksheets/roster.xml"/>'
            f'<Relationship Id="rId5" Type="{doc_rels}/sharedStrings" Target="sharedStrings.xml"/>'
            '</Relationships>')
    package = (f'<Relationships xmlns="{package_rels}">'
               f'<Relationship Id="rId1" Type="{doc_rels}/officeDocument" Target="xl/workbook.xml"/>'
               '</Relationships>')
    content_types = ('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                     '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                     '<Default Extension="xml" ContentType="application/xml"/>'
                     '<Override PartName="/xl/workbook.xml" '
                     'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
                     '<Override PartName="/xl/worksheets/roster.xml" '
                     'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
                     '<Override PartName="/xl/sharedStrings.xml" '
                     'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>'
                     '</Types>')
    output = io.BytesIO()
    with ZipFile(output, "w") as archive:
        archive.writestr("[Content_Types].xml", content_types)
        archive.writestr("_rels/.rels", package)
        archive.writestr("xl/workbook.xml", workbook)
        archive.writestr("xl/_rels/workbook.xml.rels", rels)
        archive.writestr("xl/sharedStrings.xml", ET.tostring(shared, encoding="utf-8"))
        archive.writestr("xl/worksheets/roster.xml", ET.tostring(sheet, encoding="utf-8"))
    return output.getvalue()


class V9CatalogTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = create_app(Settings(data_dir=ROOT / "data", app_llm_mode="offline"))
        cls.client = TestClient(cls.app)

    def get(self, path, **params):
        response = self.client.get(API + path, params=params)
        self.assertEqual(response.status_code, 200, response.text[:350])
        return response.json()

    def advisor(self, message, major_id="cs_2025"):
        response = self.client.post(API + "/advisor/chat", json={"major_id": major_id, "message": message})
        self.assertEqual(response.status_code, 200)
        return response.json()

    def test_graduate_catalog_counts_and_filters(self):
        catalog = self.get("/graduate-programs")
        self.assertEqual(catalog["total"], 227)
        self.assertEqual(len({row["program_id"] for row in catalog["programs"]}), 227)
        self.assertEqual(len(set(catalog["colleges"])), 29)
        self.assertEqual(len(catalog["doctoral_disciplines_overview"]), 35)
        self.assertEqual(self.get("/policies")["graduate_programs"], catalog)
        self.assertIn("8000元/年", catalog["programs"][0]["tuition_note"])
        rows = self.get("/graduate-programs", uses_408="true")["programs"]
        self.assertEqual(len(rows), 10)
        self.assertTrue(all(row["uses_national_408"] for row in rows))
        self.assertEqual(self.get("/graduate-programs", uses_408="false")["total"], 217)
        for field, value in (("college", "文学院"), ("degree_type", "学术学位"), ("math_level", "数学一"),
                             ("discipline_category", "工学")):
            with self.subTest(field=field):
                filtered = self.get("/graduate-programs", **{field: value})["programs"]
                self.assertTrue(filtered)
                self.assertTrue(all(row[field] == value for row in filtered))
        part_time = self.get("/graduate-programs", study_mode="非全日制")["programs"]
        self.assertTrue(part_time)
        self.assertTrue(all(row["study_mode"] in {"非全日制", "全日制与非全日制"} for row in part_time))
        search = self.get("/graduate-programs", q="050100")["programs"]
        self.assertTrue(search)
        self.assertTrue(all(row["program_code"] == "050100" for row in search))

    def test_graduate_major_priority_and_strict_opt_in(self):
        ranked = self.get("/graduate-programs", major_id="chinese_2025")["programs"]
        strict = self.get("/graduate-programs", major_id="chinese_2025", strict_major="true")["programs"]
        self.assertEqual(len(ranked), 227)
        self.assertGreater(len(strict), 0)
        self.assertEqual(ranked[:len(strict)], strict)
        self.assertTrue(all("汉语言文学" in row["related_undergrad_majors"] for row in strict))
        self.assertEqual(self.get("/graduate-programs", major_id="missing")["total"], 227)
        self.assertEqual(self.get("/graduate-programs", major_id="missing", strict_major="true")["total"], 0)

    def test_policy_decoders_and_startup_routing(self):
        policies = self.get("/policies")
        decoders = policies["policy_decoders"]
        errors = []
        validate_policy_decoders(decoders, errors)
        self.assertEqual(errors, [])
        self.assertEqual(len(decoders["guides"]), 14)
        self.assertIn("opc_startup", decoders["guides"])
        for guide in decoders["guides"].values():
            for field in ("eligibility_conditions_matrix", "sub_policies_encyclopedia", "plain_language_scenarios"):
                self.assertTrue(guide[field])
        self.assertIn("20,000元/年", decoders["guides"]["military_service"]["kpi_cards"][0]["value"])
        startup = policies["entrepreneurship"]
        self.assertIn("academic_leave_and_flexible_system", startup["campus_startup_support"])
        self.assertIn("city_student_startup_subsidies", startup["suzhou_opc_and_city_policies"])
        self.assertEqual(policy_destination("opc_startup")["policy_view"], "awards_academies")
        self.assertEqual(policy_destination("opc_startup")["policy_tab"], "opc_startup")
        for cue in ("OPC", "一人公司", "休学创业", "算力券"):
            with self.subTest(cue=cue):
                reply = self.advisor(f"请问{cue}怎么申请？")
                card = reply["policy_cards"][0]
                self.assertEqual(card["policy_tab"], "opc_startup")
                self.assertEqual(card["policy_view"], "awards_academies")
                self.assertEqual(card["policy_target_tab"], "opc_startup")
                self.assertTrue(reply["cited_sources"])

    def test_outlets_ai_risk_and_unrestricted_priority(self):
        rows = self.get("/outlets")
        self.assertEqual(len({row["outlet_id"] for row in rows}), 306)
        self.assertEqual(len(rows), 306)
        risk_levels = set()
        for row in rows:
            risk_levels.add(AIImpactWarning.model_validate(row["ai_impact_warning"]).risk_level)
            for year in range(2025, 2029):
                self.assertIn(str(year), row["fresh_grad_requirements"]["cohort_scope"])
        self.assertEqual(risk_levels, {"高冲击预警", "中度重构", "低冲击高壁垒"})
        for risk in risk_levels:
            filtered = self.get("/outlets", ai_risk=risk, prioritize_major_id="cs_2025")
            self.assertEqual({row["outlet_id"] for row in filtered},
                             {row["outlet_id"] for row in rows if row["ai_impact_warning"]["risk_level"] == risk})
        priority = self.get("/outlets", prioritize_major_id="cs_2025")
        legacy = self.get("/outlets", major_id="cs_2025")
        strict = self.get("/outlets", prioritize_major_id="cs_2025", strict_major="true")
        self.assertEqual(len(priority), 306)
        self.assertEqual(priority, self.get("/outlets", major_id="cs_2025", strict_major="false"))
        self.assertLess(len(legacy), len(rows))
        self.assertEqual({row["outlet_id"] for row in legacy}, {row["outlet_id"] for row in strict})
        self.assertEqual({row["outlet_id"] for row in priority[:len(strict)]}, {row["outlet_id"] for row in strict})

    def test_playbooks_and_company_catalog(self):
        catalog = self.get("/career-playbooks", major_id="chinese_norm_2025")
        playbook_ids = {row["playbook_id"] for row in catalog["playbooks"]}
        major_ids = {row["major_id"] for row in self.get("/majors/catalog")["majors"]}
        self.assertEqual(len(playbook_ids), 6)
        self.assertEqual(len(major_ids), 143)
        self.assertEqual(set(catalog["major_to_playbook_map"]), major_ids)
        self.assertEqual(set(catalog["major_to_playbook_map"].values()), playbook_ids)
        self.assertEqual(catalog["major_to_playbook_map"]["chinese_norm_2025"], catalog["matched_playbook"]["playbook_id"])
        self.assertEqual(len({row["why_standard_tech_flow_fails"] for row in catalog["playbooks"]}), 6)
        companies = self.get("/companies")
        self.assertEqual(len({row["company_id"] for row in companies}), 100)
        self.assertEqual(len(companies), 100)
        for row in companies:
            self.assertTrue(row["official_careers_url"].startswith("https://"))
            self.assertNotIn(SALARY_REDACTION, json.dumps(row, ensure_ascii=False))
        microsoft = next(row for row in companies if row["company_id"] == "yrd_sz_microsoft")
        for field in ("city", "industry_sector", "company_type"):
            with self.subTest(field=field):
                filtered = self.get("/companies", **{field: microsoft[field]})
                self.assertIn(microsoft, filtered)
                self.assertTrue(all(row[field] == microsoft[field] for row in filtered))
        cluster = microsoft["discipline_clusters"][0]
        self.assertTrue(all(cluster in row["discipline_clusters"]
                            for row in self.get("/companies", discipline_cluster=cluster)))
        self.assertIn(microsoft, self.get("/companies", q="微软"))
        priority = self.get("/companies", major_id="cs_2025")
        strict = self.get("/companies", major_id="cs_2025", strict_major="true")
        self.assertEqual(len(priority), 100)
        self.assertTrue(strict)
        self.assertEqual(priority[:len(strict)], strict)
        self.assertTrue("计算机科学与技术" in strict[0]["suited_majors"])
        self.assertTrue(all("计算机科学与技术" in row["suited_majors"] or "hot_tech_hardcore" in row["discipline_clusters"] for row in strict))
        outlet = self.get("/outlets", q="Java")[0]
        related = self.get(f"/outlets/{outlet['outlet_id']}/resources")["matched_companies"]
        self.assertLessEqual(len(related), 6)
        self.assertGreaterEqual(len(related), 4)
        self.assertTrue(any(set(outlet["related_majors"]) & set(row["suited_majors"]) for row in related))
        self.assertTrue(all(row in companies for row in related))
        self.assertGreaterEqual(len(self.get("/outlets/gov_jiangsu_civil_servant/resources")["matched_companies"]), 4)

    def test_advisor_catalog_links_load(self):
        for cue, module in (("研究生招生目录有哪些考408", "graduate_programs"), ("江浙沪实习公司", "yrd_companies"),
                            ("冷门专业求职", "career_playbooks"), ("AI冲击风险", "ai_risk")):
            with self.subTest(cue=cue):
                reply = self.advisor(cue)
                self.assertEqual(reply["module_links"][0]["module"], module)
                self.assertEqual(self.client.get(reply["module_links"][0]["url"]).status_code, 200)
                self.assertTrue(reply["cited_sources"])
                self.assertNotIn(SALARY_REDACTION, reply["reply"])

    def test_aid_guardrail_preserves_official_cells_without_exempting_pay_or_prose(self):
        guardrail = Guardrail()
        for text in ("学费8000元/年", "学费10000—18000元/年", "8000元/年", "10000—18000元/年", "场地租金补贴5000元/年",
                     "一次性创业补贴2000元/年", "创业社会保险补贴每月补贴1100元"):
            with self.subTest(text=text):
                self.assertEqual(guardrail.filter_text(text, preserve_scholarship=True), (text, True))
                self.assertFalse(guardrail.filter_text(text)[1])
        for pay in ("月薪", "年薪", "起薪", "薪资", "授薪", "带薪", "日薪", "300元/天", "8k/月",
                    "实习岗位8000元/年", "offer 8000元/年"):
            with self.subTest(pay=pay):
                issues = catalog_privacy_issues(
                    {"guides": {"financial_aid": {"kpi_cards": [{"label": "国家助学金", "value": pay}]}}},
                    catalog_name="policy_decoder_guides.json", preserve_scholarship=True)
                self.assertTrue(any(category == "SALARY" for _, category, _ in issues))
                self.assertIn(SALARY_REDACTION, guardrail.filter_text("学费8000元/年，" + pay,
                                                                      preserve_scholarship=True)[0])
        major_names = catalog_academic_names(json.loads((ROOT / "data/majors/suda_all_majors_catalog.json").read_text(
            encoding="utf-8-sig")))
        companies = {"companies": [{"company_id": "yrd_sh_mihoyo", "company_name": "上海米哈游网络科技股份有限公司",
                                    "short_name": "米哈游", "city": "宁波", "suited_majors": ["金融学"],
                                    "company_profile": "我叫张小明，电话１３８００１３８０００。"}]}
        issues = catalog_privacy_issues(companies, major_names=major_names, catalog_name="yrd_internship_companies.json")
        self.assertEqual(len(issues), 2)
        self.assertTrue(all(path.endswith("company_profile") for path, _, _ in issues))
        companies["companies"][0]["short_name"] = "张小明"
        self.assertTrue(any(path.endswith("short_name") for path, _, _ in catalog_privacy_issues(
            companies, major_names=major_names, catalog_name="yrd_internship_companies.json")))


class V9StudentAuthTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db = Path(temp.name) / "runtime" / "students.db"
        self.operator = {"Authorization": "Bearer v9-operator-test"}
        settings = Settings(data_dir=ROOT / "data", student_db_path=self.db, app_llm_mode="offline",
                            student_import_token="v9-operator-test")
        self.client = TestClient(create_app(settings))

    def login(self, student_id, password, status=200):
        response = self.client.post(API + "/auth/login", json={"student_id": student_id, "password": password})
        self.assertEqual(response.status_code, status, response.text)
        if status != 200:
            self.assertNotIn(student_id, response.text)
            return {}
        login = response.json()
        self.assertEqual(set(login["student"]), {"student_id", "name", "major_id", "major_name",
                                                "class_name", "must_change_password"})
        return login

    def import_roster(self, **kwargs):
        response = self.client.post(API + "/auth/import", headers=self.operator, **kwargs)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        self.assertEqual(set(result), {"imported", "updated", "skipped", "total_roster", "warnings", "default_password_hint"})
        return result

    def test_fresh_database_template_and_demo_accounts(self):
        self.assertFalse(self.db.exists())
        template = self.client.get(API + "/auth/template")
        self.assertTrue(template.content.startswith(b"\xef\xbb\xbf"))
        rows = list(csv.DictReader(io.StringIO(template.content.decode("utf-8-sig"))))
        self.assertEqual(len(rows), 3)
        self.assertTrue(all(row["姓名"].startswith("模拟") for row in rows))
        for row in rows:
            login = self.login(row["学号"], "suda2026")
            self.assertFalse(login["student"]["must_change_password"])
        with closing(sqlite3.connect(self.db)) as conn, conn:
            salts = conn.execute("SELECT password_salt FROM students").fetchall()
            self.assertEqual(len(set(salts)), 3)
            self.assertTrue(all(len(bytes.fromhex(salt)) == 16 for salt, in salts))
            conn.execute("DELETE FROM students WHERE student_id='2026000003'")
        self.assertEqual(self.client.get(API + "/auth/roster/summary").json()["total_students"], 2)

    def test_csv_session_password_change_logout_and_cross_major_access(self):
        student_id = "2026900004"
        csv_bytes = f"学号,姓名,专业,班级\r\n{student_id},模拟CSV同学,汉语言文学（师范）,模拟班级\r\n".encode("utf-8-sig")
        self.assertEqual(self.import_roster(files={"file": ("roster.csv", csv_bytes, "text/csv")})["imported"], 1)
        self.login(student_id, "wrong-password", status=401)
        login = self.login(student_id, "suda900004")
        self.assertEqual(login["student"]["major_id"], "chinese_norm_2025")
        self.assertTrue(login["student"]["must_change_password"])
        headers = {"Authorization": "Bearer " + login["token"]}
        other_login = self.login(student_id, "suda900004")
        other_headers = {"Authorization": "Bearer " + other_login["token"]}
        self.assertEqual(self.client.get(API + "/auth/me", headers=headers).json()["student"], login["student"])
        for endpoint in ("/majors/cs_2025/plan", "/labs", "/outlets", "/graduate-programs", "/companies", "/policies"):
            with self.subTest(endpoint=endpoint):
                response = self.client.get(API + endpoint, headers=headers)
                self.assertEqual(response.status_code, 200, response.text[:200])
        self.assertEqual(len(self.client.get(API + "/outlets", headers=headers).json()), 306)
        change = API + "/auth/change-password"
        self.assertEqual(self.client.post(change, headers=headers,
                                         json={"current_password": "suda900004", "new_password": "short"}).status_code, 422)
        self.assertEqual(self.client.post(change, headers=headers,
                                         json={"current_password": "wrong", "new_password": "changed-pass"}).status_code, 401)
        response = self.client.post(change, headers=headers,
                                    json={"current_password": "suda900004", "new_password": "changed-pass"})
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["student"]["must_change_password"])
        self.assertFalse(self.client.get(API + "/auth/me", headers=other_headers).json()["authenticated"])
        self.assertEqual(self.client.post(API + "/auth/logout", headers=headers).status_code, 200)
        self.assertEqual(self.client.get(API + "/auth/me", headers=headers).json(), {"authenticated": False, "student": None})
        self.login(student_id, "suda900004", status=401)
        self.login(student_id, "changed-pass")
        with closing(sqlite3.connect(self.db)) as conn, conn:
            stored = conn.execute("SELECT password_hash, password_salt FROM students WHERE student_id=?",
                                  (student_id,)).fetchone()
            self.assertEqual(len(bytes.fromhex(stored[0])), 32)
            self.assertEqual(len(bytes.fromhex(stored[1])), 16)
            self.assertNotIn(login["token"], {row[0] for row in conn.execute("SELECT token_hash FROM sessions")})

    def test_json_xlsx_tsv_aggregate_and_import_authorization(self):
        endpoint = API + "/auth/import"
        row = {"student_id": "AB4", "name": "模拟JSON同学", "major_name": "计算机科学与技木", "class": "模拟小班"}
        payload = {"records": [row, row, {"name": "模拟缺列同学"}], "default_password_rule": "suda_last6"}
        self.assertEqual(self.client.post(endpoint, json=payload).status_code, 403)
        result = self.import_roster(json=payload)
        self.assertEqual((result["imported"], result["updated"], result["skipped"], result["total_roster"]), (1, 0, 2, 4))
        self.assertTrue(any("近似" in warning for warning in result["warnings"]))
        for private_value in row.values():
            self.assertNotIn(private_value, json.dumps(result, ensure_ascii=False))
        login = self.login("AB4", "sudaAB4")
        self.assertEqual(login["student"]["major_id"], "cs_2025")
        updated = self.import_roster(json={"records": [{**row, "name": "模拟新姓名"}]})
        self.assertEqual((updated["imported"], updated["updated"]), (0, 1))
        self.assertEqual(self.login("AB4", "sudaAB4")["student"]["name"], "模拟新姓名")
        result = self.import_roster(files={"file": ("roster.xlsx", xlsx_roster("2026900006"),
                                                   "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")})
        self.assertEqual(result["imported"], 1)
        self.assertEqual(self.login("2026900006", "xlsx-test-pass")["student"]["major_id"], "clinical_med_2025")
        tsv = "student_id\tname\tmajor\tclass_name\n2026900007\t模拟TSV同学\t模拟无法匹配专业\t模拟临医班\n"
        result = self.import_roster(files={"file": ("roster.tsv", tsv.encode("utf-8"), "text/tab-separated-values")})
        self.assertEqual(result["imported"], 1)
        self.assertTrue(result["warnings"])
        summary = self.client.get(API + "/auth/roster/summary").json()
        self.assertEqual(set(summary), {"total_students", "by_major", "by_class_count"})
        self.assertEqual(summary["total_students"], 6)
        self.assertEqual(summary["by_class_count"], 5)
        self.assertTrue(all(set(row) == {"major_id", "major_name", "count"} for row in summary["by_major"]))
        summary_text = json.dumps(summary, ensure_ascii=False)
        for value in ("AB4", "2026900006", "2026900007", "模拟新姓名", "模拟表格同学", "模拟小班",
                      "模拟临医班", "模拟无法匹配专业", "xlsx-test-pass", "sudaAB4"):
            self.assertNotIn(value, summary_text)

    def test_corrupt_upload_does_not_create_or_mutate_roster(self):
        response = self.client.post(API + "/auth/import", headers=self.operator,
                                    files={"file": ("roster.xlsx", b"not-a-zip", "application/octet-stream")})
        self.assertEqual(response.status_code, 422)
        self.assertFalse(self.db.exists())

    def test_p0_1_forged_header_zip_bomb_is_rejected_without_unbounded_read(self):
        buf = io.BytesIO()
        with ZipFile(buf, "w", compression=8) as zf:
            zf.writestr("xl/workbook.xml", b"<a/>" + b" " * (9 * 1024 * 1024))
        raw = bytearray(buf.getvalue())
        # Forge LFH (offset 22) and CDH uncompressed size fields to 10 bytes.
        import struct
        real_size = struct.pack("<I", 4 + 9 * 1024 * 1024)
        fake_size = struct.pack("<I", 10)
        forged = bytes(raw).replace(real_size, fake_size)
        response = self.client.post(
            API + "/auth/import", headers=self.operator,
            files={"file": ("bomb.xlsx", forged, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
        self.assertEqual(response.status_code, 422)
        self.assertFalse(self.db.exists())

    def test_p0_2_commercial_shorthand_pay_blocked_even_with_preserve_scholarship(self):
        guardrail = Guardrail()
        samples = [
            "学费补贴 15k每月",
            "算力券 每月20k",
            "学费 30万每年",
            "学费 10k monthly",
            "算力券 20w每年",
        ]
        for text in samples:
            with self.subTest(text=text):
                clean, passed = guardrail.filter_text(text, audit=False, preserve_scholarship=True)
                self.assertFalse(passed, f"Expected redaction for {text!r}, got {clean!r}")
                self.assertIn("[相关内容已隐藏]", clean)

    def test_p0_3_proxy_headers_disable_loopback_auto_trust(self):
        local_app = create_app(Settings(student_db_path=self.db, student_import_token=""))
        local_client = TestClient(local_app, base_url="http://127.0.0.1:8000")
        payload = {"records": [{"student_id": "2026900099", "name": "模拟代理同学", "major": "法学", "class": "模拟1班"}]}
        for header in ("X-Forwarded-For", "Forwarded", "X-Real-IP", "X-Forwarded-Host"):
            with self.subTest(header=header):
                resp = local_client.post(API + "/auth/import", json=payload, headers={header: "203.0.113.9"})
                self.assertEqual(resp.status_code, 403)

    def test_p1_3_all_143_majors_have_yrd_company_matches(self):
        majors = self.client.get(API + "/majors/catalog").json()["majors"]
        self.assertEqual(len(majors), 143)
        for row in majors:
            companies = self.client.get(API + "/companies", params={"major_id": row["major_id"], "strict_major": "true"}).json()
            self.assertGreater(len(companies), 0, f"Major {row['major_id']} ({row['major_name']}) had 0 YRD company matches")


if __name__ == "__main__":
    unittest.main()
