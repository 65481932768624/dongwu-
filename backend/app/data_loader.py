import json
import logging
import re
from collections import Counter
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from threading import Lock
from urllib.parse import urlsplit

from pydantic import ValidationError

from .llm.guardrail import Guardrail
from .schemas import (
    CompetitionItem, CourseItem, CrossMajorRole, DirectionItem, DirectionsCatalogResponse, LabItem, MajorPlan, ModuleRequirement,
    OutletItem, PaperItem, PoliciesBundle, RoadmapStage, TransferEquivalence, TransferRules,
    WhitelistCatalogMeta, WhitelistSummaryItem,
)

logger = logging.getLogger(__name__)
UNKNOWN = "未检索到公开信息"
PROVENANCE = ("source_url", "collected_at", "confidence_status", "stale_warning")
CATALOG_PATHS = (
    "labs/labs_suda.json", "competitions/core_competitions.json",
    "competitions/whitelist_catalog_84.json", "pathways/outlets.json",
    "policies/advancement_policies.json", "policies/scholarships_suda.json",
    "policies/entrepreneurship_suda.json",
    "directions/directions_catalog.json", "policies/all_advancement_policies_suda.json",
    "policies/party_youth_league_suda.json", "policies/study_abroad_suda.json",
)


def as_list(value):
    if isinstance(value, list):
        return value
    if value is None or value == "":
        return []
    return [value]


def strings(value) -> list[str]:
    if isinstance(value, dict):
        return [entry for group in value.values() for entry in strings(group)]
    return [str(item).strip() for item in as_list(value) if isinstance(item, (str, int, float)) and str(item).strip()]


def with_aliases(raw: dict, **aliases) -> dict:
    result = {key: value for key, value in raw.items() if value is not None}
    for field, names in aliases.items():
        if field not in result:
            for name in names:
                if raw.get(name) is not None:
                    result[field] = raw[name]
                    break
    return result


def items(raw, *keys) -> list[dict]:
    if isinstance(raw, dict):
        raw = next((raw[key] for key in (*keys, "items") if isinstance(raw.get(key), list)), [])
    return [entry for entry in as_list(raw) if isinstance(entry, dict)]


def provenance(raw, today: date, parent=None) -> dict:
    root = parent if isinstance(parent, dict) else {}
    fields = {key: raw.get(key) or root.get(key) for key in PROVENANCE[:3]}
    fields["source_url"] = next(
        (value for record in (raw, root) for key in ("source_url", "official_url")
         if isinstance(value := record.get(key), str) and is_http_url(value)), UNKNOWN
    )
    fields["collected_at"] = str(fields["collected_at"] or "")
    confidence = fields["confidence_status"]
    fields["confidence_status"] = confidence if confidence in ("已核实", "待核实", "未检索到") else "待核实"
    try:
        fields["stale_warning"] = (today - date.fromisoformat(fields["collected_at"])).days > 90
    except ValueError:
        fields["stale_warning"] = False
    return fields


def is_http_url(value: str) -> bool:
    try:
        url = urlsplit(value)
        return url.scheme in ("https", "http") and bool(url.hostname)
    except ValueError:
        return False


def validated(model, raw):
    try:
        return model.model_validate(raw)
    except ValidationError:
        logger.warning("Skipping invalid data record for %s", model.__name__)
        return None


def transfer_rules(raw, major: dict) -> TransferRules | None:
    raw = raw if isinstance(raw, dict) else {}
    equivalents = next((raw[key] for key in (
        "common_equivalences", "transfer_equivalences", "equivalences", "common_credit_substitutions"
    ) if raw.get(key)), major.get("transfer_equivalences", []))
    if not raw and not equivalents:
        return None
    if isinstance(equivalents, dict):
        equivalents = [{"source_course_name": key, "target_course_name": value} for key, value in equivalents.items()]
    notes = strings(raw.get("tips"))
    for key in ("out_quota_rule", "special_circumstances", "risk_notice", "competition_or_portfolio_bonus"):
        notes.extend(strings(raw.get(key)))
    rules = []
    for entry in as_list(equivalents):
        if isinstance(entry, str):
            notes.append(entry)
            parts = re.split(r"\s*(?:⇄|⇔|→|->)\s*", entry, maxsplit=1)
            if len(parts) == 2:
                rules.append(TransferEquivalence(source_course_name=parts[0], target_course_name=parts[1], note=entry))
        elif isinstance(entry, dict):
            fields = with_aliases(
                entry, source_course_name=("source_name", "source_course", "from_course", "from"),
                target_course_name=("target_name", "target_course", "to_course", "to"),
                source_course_id=("source_id", "from_id"), target_course_id=("target_id", "to_id"),
                credit_ratio=("ratio",),
            )
            fields.setdefault("source_course_name", fields.get("source_course_id", ""))
            fields.setdefault("target_course_name", fields.get("target_course_id", ""))
            match = validated(TransferEquivalence, fields)
            if match and match.source_course_name and match.target_course_name:
                rules.append(match)
    return TransferRules(
        gpa_requirement=str(raw.get("gpa_requirement") or raw.get("base_gpa_requirement") or UNKNOWN),
        assessment_method=str(raw.get("assessment_method") or UNKNOWN), common_equivalences=rules, tips=notes,
    )


def load_major(raw: dict, fallback_id: str, today: date, parent) -> MajorPlan | None:
    fields = with_aliases(raw, major_id=("id",), major_name=("name", "title"))
    fields.setdefault("major_id", fallback_id)
    fields.setdefault("major_name", fields["major_id"])
    fields.setdefault("college", UNKNOWN)
    modules = []
    for entry in items(fields.get("modules")):
        module = validated(ModuleRequirement, with_aliases(entry, module_name=("name", "module")))
        if module:
            modules.append(module)
    courses = {}
    for entry in items(fields.get("courses")):
        course = with_aliases(entry, course_id=("id", "code"), name=("course_name", "title"),
                              prerequisites=("prerequisite_ids", "prerequisite"))
        course.setdefault("name", course.get("course_id"))
        course["prerequisites"] = strings(course.get("prerequisites"))
        course["skills_gained"] = strings(course.get("skills_gained"))
        parsed = validated(CourseItem, course)
        if parsed and parsed.course_id:
            courses[parsed.course_id] = parsed
    names = {course.name: course_id for course_id, course in courses.items()}
    for course in courses.values():
        course.prerequisites = list(dict.fromkeys(names.get(key, key) if key not in courses else key
                                                  for key in course.prerequisites))
    fields.update(provenance(raw, today, parent), modules=modules, courses=list(courses.values()),
                  transfer_rules=transfer_rules(fields.get("transfer_rules"), fields))
    return validated(MajorPlan, fields)


def load_lab(fields: dict) -> LabItem | None:
    fields = with_aliases(fields, lab_id=("id",), lab_name=("name", "title"), advisor_name=("advisor", "mentor"))
    fields.setdefault("lab_name", fields.get("lab_id"))
    fields.setdefault("college", UNKNOWN)
    fields.setdefault("advisor_name", UNKNOWN)
    for key in ("related_majors", "research_directions", "achievements"):
        fields[key] = strings(fields.get(key))
    skills = fields.get("required_skills")
    if isinstance(skills, dict):
        skills = with_aliases(skills, core_tech=("core", "required", "must_have"), nice_to_have=("bonus", "optional"))
        fields["required_skills"] = {
            "core_tech": strings(skills.get("core_tech")), "nice_to_have": strings(skills.get("nice_to_have")),
            "freshman_prep_advice": "；".join(strings(skills.get("freshman_prep_advice"))),
        }
    else:
        fields["required_skills"] = {"core_tech": strings(skills)}
    email = fields.get("public_email", "")
    sourced = fields["source_url"].startswith(("https://", "http://"))
    if (fields["confidence_status"] != "已核实" or not sourced or not isinstance(email, str)
            or not re.fullmatch(r"[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+", email)):
        fields["public_email"] = UNKNOWN
    fields["representative_papers"] = [
        paper for entry in items(fields.get("representative_papers"))
        if (paper := validated(PaperItem, with_aliases(entry, title=("name",))))
        and (paper.url.startswith(("https://", "http://")) or (sourced and fields["confidence_status"] == "已核实"))
    ]
    return validated(LabItem, fields)


def load_competition(fields: dict) -> CompetitionItem | None:
    fields = with_aliases(fields, comp_id=("id", "competition_id"), name=("title",))
    for key in ("related_majors", "suitable_grades", "required_skills"):
        fields[key] = strings(fields.get(key))
    if isinstance(fields.get("tier"), str):
        fields["tier"] = fields["tier"].strip().upper()
    roles = fields.get("cross_major_roles")
    if isinstance(roles, dict):
        roles = [dict(description, role=name) if isinstance(description, dict)
                 else {"role": name, "responsibilities": description} for name, description in roles.items()]
    fields["cross_major_roles"] = [
        role for entry in items(roles)
        if (role := validated(CrossMajorRole, {**entry, "recommended_majors": strings(entry.get("recommended_majors"))}))
    ]
    return validated(CompetitionItem, fields)


def load_outlet(fields: dict) -> OutletItem | None:
    fields = with_aliases(fields, outlet_id=("id",), title=("name",))
    for key in ("related_majors", "jd_core_requirements", "must_have_skills", "bonus_skills",
                "recommended_projects", "recommended_certs_or_tools"):
        fields[key] = strings(fields.get(key))
    roadmap = fields.get("learning_roadmap")
    if isinstance(roadmap, dict):
        roadmap = [dict(value, stage=stage) if isinstance(value, dict) else {"stage": stage, "topics": value}
                   for stage, value in roadmap.items()]
    fields["learning_roadmap"] = [
        stage for entry in items(roadmap)
        if (stage := validated(RoadmapStage, {**entry, "topics": strings(entry.get("topics")),
                                             "deliverables": strings(entry.get("deliverables"))}))
    ]
    return validated(OutletItem, fields)


@dataclass(frozen=True)
class DataSnapshot:
    majors: dict[str, MajorPlan]
    labs: list[LabItem]
    competitions: list[CompetitionItem]
    outlets: list[OutletItem]
    whitelist: WhitelistCatalogMeta
    policies: PoliciesBundle
    freshness: dict[str, int]
    directions: DirectionsCatalogResponse


class DataLoader:
    def __init__(self, data_dir: Path) -> None:
        self.data_dir = Path(data_dir)
        self._lock = Lock()
        self._guardrail = Guardrail()
        self._signature = None
        self._snapshot = None

    def _read(self, path: Path):
        raw = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(raw, (dict, list)):
            raise ValueError("Expected a JSON object or array")
        return self._guardrail.clean_data(raw, preserve_scholarship=(path.name == "scholarships_suda.json"))

    def reload(self, *, force: bool = True) -> DataSnapshot:
        with self._lock:
            today = date.today()
            failed = False
            try:
                major_paths = sorted(path for path in (self.data_dir / "majors").iterdir() if path.suffix == ".json")
            except FileNotFoundError:
                major_paths = []
            except OSError:
                logger.warning("Unable to list the majors data directory")
                major_paths = []
                failed = True
            catalog_paths = [self.data_dir / filename for filename in CATALOG_PATHS]
            paths = major_paths + catalog_paths
            signatures = {}
            for path in paths:
                try:
                    stat = path.stat()
                    signatures[path] = (stat.st_mtime_ns, stat.st_size)
                except FileNotFoundError:
                    if path in major_paths:
                        failed = True
                        logger.warning("Data file %s disappeared during reload", path.name)
                except OSError:
                    logger.warning("Unable to stat data file %s", path.name)
                    failed = True
            signature = (today, signatures)
            if self._snapshot is not None and (failed or (not force and signature == self._signature)):
                return self._snapshot
            loaded = {}
            for path in signatures:
                try:
                    loaded[path] = self._read(path)
                except (OSError, ValueError):
                    logger.warning("Unable to read or parse data file %s", path.name)
                    if self._snapshot is not None:
                        return self._snapshot
                    failed = True
            majors = {}
            for path in major_paths:
                raw = loaded.get(path)
                rows = items(raw, "majors", "plans")
                if isinstance(raw, dict) and not any(key in raw for key in ("items", "majors", "plans")):
                    rows = [raw]
                for row in rows:
                    plan = load_major(row, path.stem, today, raw)
                    if plan:
                        majors[plan.major_id] = plan
            (labs_raw, comps_raw, catalog_raw, outlets_raw, advancement, scholarships, entrepreneurship,
             directions_raw, all_advancement, party_youth_league, study_abroad) = (loaded.get(path) for path in catalog_paths)

            def load_rows(raw, key, convert):
                return [item for row in items(raw, key)
                        if (item := convert({**row, **provenance(row, today, raw)}))]

            labs = load_rows(labs_raw, "labs", load_lab)
            competitions = load_rows(comps_raw, "competitions", load_competition)
            outlets = load_rows(outlets_raw, "outlets", load_outlet)
            direction_rows = load_rows(directions_raw, "directions", lambda row: validated(DirectionItem, row))
            direction_root = directions_raw if isinstance(directions_raw, dict) else {}
            directions = DirectionsCatalogResponse(
                version=str(direction_root.get("version", "3.0")), collected_at=str(direction_root.get("collected_at", "")),
                total=len(direction_rows), domain_groups=strings(direction_root.get("domain_groups")), directions=direction_rows,
            )
            freshness = Counter(verified_count=0, pending_count=0, stale_count=0)

            def count(fields: dict) -> None:
                freshness["verified_count" if fields["confidence_status"] == "已核实" else "pending_count"] += 1
                freshness["stale_count"] += fields["stale_warning"]

            for entry in (*majors.values(), *labs, *competitions, *outlets, *direction_rows):
                count(entry.model_dump(include=set(PROVENANCE)))
            catalog = catalog_raw if isinstance(catalog_raw, dict) else {}
            catalog_entries = []
            for index, row in enumerate(items(catalog_raw, "competitions", "catalog"), 1):
                fields = with_aliases(row, index=("no", "rank"), name=("title",),
                                      suitable_disciplines=("applicable_disciplines",))
                fields.setdefault("index", index)
                fields["suitable_disciplines"] = strings(fields.get("suitable_disciplines"))
                item = validated(WhitelistSummaryItem, fields)
                if item:
                    catalog_entries.append(item)
                    count(provenance(row, today, catalog))
            catalog_source = dict(catalog)
            sources = {row["source_url"] for row in items(catalog_raw, "competitions", "catalog")
                       if isinstance(row.get("source_url"), str)}
            if len(sources) == 1:
                catalog_source.setdefault("source_url", next(iter(sources)))
            catalog_fields = provenance(catalog_source, today)
            whitelist = WhitelistCatalogMeta(
                **catalog_fields, edition=str(catalog.get("edition") or catalog.get("catalog_name")
                                              or WhitelistCatalogMeta.model_fields["edition"].default),
                total_count=len(catalog_entries), items=catalog_entries,
            )

            def policy_tree(value, parent=None):
                if isinstance(value, list):
                    return [policy_tree(row, parent) for row in value]
                if not isinstance(value, dict):
                    return value
                if value and all(isinstance(child, (dict, list)) for child in value.values()):
                    return {key: policy_tree(child, parent) for key, child in value.items()}
                row = with_aliases(value, source_url=("official_url", "url", "platform_url"))
                fields = provenance(row, today, parent)
                if any(key in row for key in ("source_url", "confidence_status")):
                    count(fields)
                return {**{key: policy_tree(child, fields) for key, child in value.items()}, **fields}

            def policy_group(raw, key):
                if isinstance(raw, list):
                    return {"items": policy_tree(items(raw, key, "policies"))}
                return policy_tree(raw) if isinstance(raw, dict) else {}

            if isinstance(all_advancement, dict) and "sections" in all_advancement and not isinstance(all_advancement["sections"], dict):
                logger.warning("Invalid structure in all_advancement_policies_suda.json: sections must be a dict")
                failed = True
                if self._snapshot is not None:
                    return self._snapshot
                all_advancement = {}
            groups = {"advancement": advancement, "entrepreneurship": entrepreneurship, "all_advancement": all_advancement,
                      "party_youth_league": party_youth_league, "study_abroad": study_abroad}
            policies = PoliciesBundle(
                **{key: policy_group(raw, key) for key, raw in groups.items()},
                scholarships=policy_tree(items(scholarships, "scholarships", "policies"), scholarships),
                scholarships_note=str(scholarships.get("note", "")) if isinstance(scholarships, dict) else "",
                metadata={key: provenance(with_aliases(raw, source_url=("official_url", "url")) if isinstance(raw, dict)
                                          else {}, today)
                          for key, raw in {**groups, "scholarships": scholarships}.items() if raw},
            )
            snapshot = DataSnapshot(majors, labs, competitions, outlets, whitelist, policies, dict(freshness), directions)
            if not failed:
                self._snapshot, self._signature = snapshot, signature
            return snapshot
