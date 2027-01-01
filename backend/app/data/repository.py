"""Snapshot repository and thread-safe hot-reloading data loader."""
import json
import logging
from collections import Counter
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from threading import Lock
from typing import Any

from ..catalog_privacy import catalog_academic_names, catalog_privacy_issues, is_student_catalog
from ..core.guardrail import OFFICIAL_AID_FILES, Guardrail
from ..experience_validation import complete_experiences
from ..schemas import (
    AllMajorsCatalogResponse,
    CareerPlaybooksResponse,
    CatalogMajorItem,
    CompetitionItem,
    DirectionsCatalogResponse,
    GraduateProgramsResponse,
    LabItem,
    MajorPlan,
    OutletItem,
    PoliciesBundle,
    WhitelistCatalogMeta,
    WhitelistSummaryItem,
    YrdCompanyItem,
)
from .parsers import catalog_plan, load_competition, load_direction, load_lab, load_major, load_outlet
from .provenance import (
    CATALOG_PATHS,
    DEEP_OUTLET_MINIMUMS,
    FRESHNESS_DAYS,
    LEGACY_OUTLET_MINIMUMS,
    MAJOR_CATALOG,
    PROVENANCE,
    REVIEW_LEAD_DAYS,
    complete_credit_rules,
    items,
    normalized_college,
    provenance,
    strings,
    validated,
    with_aliases,
)

logger = logging.getLogger(__name__.rsplit(".data.", 1)[0] + ".data_loader")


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
    majors_catalog: AllMajorsCatalogResponse = field(default_factory=AllMajorsCatalogResponse)
    intent_taxonomy: dict[str, Any] = field(default_factory=dict)
    experiences: dict[str, Any] = field(default_factory=dict)
    stale_review_items: list[dict[str, Any]] = field(default_factory=list)
    yrd_companies: list[YrdCompanyItem] = field(default_factory=list)
    career_playbooks: dict[str, Any] = field(default_factory=dict)


class DataLoader:
    def __init__(self, data_dir: Path) -> None:
        self.data_dir = Path(data_dir)
        self._lock = Lock()
        self._guardrail = Guardrail()
        self._signature = None
        self._snapshot = None
        self._outlet_counts: dict[Path, int] = {}

    def _read(self, path: Path, *, strict: bool = True, major_names=None):
        raw = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(raw, (dict, list)):
            raise ValueError("Expected a JSON object or array")
        if path.name == "v6_experiences.json" and not complete_experiences(raw):
            raise ValueError("Incomplete v7.0 experiences")
        if is_student_catalog(path):
            is_pathway = path.parent.name == "pathways"
            if path.parent.name in {"pathways", "policies"} and major_names is None:
                catalog_path = self.data_dir / "majors" / MAJOR_CATALOG
                catalog = json.loads(catalog_path.read_text(encoding="utf-8-sig")) if catalog_path.is_file() else {}
                major_names = catalog_academic_names(catalog)
            if issues := catalog_privacy_issues(
                raw, major_names=major_names or (),
                preserve_scholarship=path.name in OFFICIAL_AID_FILES,
                scan_names=path.parent.name in {"pathways", "policies"},
                catalog_name=path.name,
            ):
                if not strict and (is_pathway or path.parent.name == "policies"):
                    # Preserve live availability for legacy outlet imports after removing the private prose.
                    return self._guardrail.clean_data(
                        raw, free_text=True, major_names=major_names or (),
                        preserve_scholarship=path.name in OFFICIAL_AID_FILES,
                    )
                location, category, _ = issues[0]
                raise ValueError(f"{path.name}: {category} at {location}")
            return raw
        verified_labs = (path.parent.name, path.name) == ("labs", "labs_suda.json")
        if verified_labs:
            # Lab rows may inherit published provenance from the collection.
            rows = raw.get("labs") if isinstance(raw, dict) else raw
            if isinstance(rows, list):
                normalized = [{**row, **provenance(row, date.today(), raw)} if isinstance(row, dict) else row for row in rows]
                raw = {**raw, "labs": normalized} if isinstance(raw, dict) else normalized
        return self._guardrail.clean_data(
            raw, preserve_scholarship=path.name in OFFICIAL_AID_FILES, verified_labs=verified_labs,
        )

    def reload(self, *, force: bool = True, strict: bool = False) -> DataSnapshot:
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
            major_catalog_path = self.data_dir / "majors" / MAJOR_CATALOG
            deep_paths = [self.data_dir / filename for filename in DEEP_OUTLET_MINIMUMS]
            paths = major_paths + catalog_paths + deep_paths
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
            experiences_path = self.data_dir / "interactive/v6_experiences.json"
            if experiences_path not in signatures:
                if strict and (major_catalog_path in signatures or self._snapshot and self._snapshot.experiences):
                    raise ValueError("Missing v7.0 experiences source")
                if self._snapshot and self._snapshot.experiences:
                    return self._snapshot
            signature = (today, signatures)
            if failed and strict:
                raise ValueError("Unable to inspect the complete source snapshot")
            if self._snapshot is not None and (failed or (not strict and not force and signature == self._signature)):
                return self._snapshot
            loaded = {}
            major_names = catalog_academic_names({})
            for path in signatures:
                try:
                    loaded[path] = self._read(path, strict=strict, major_names=major_names)
                    if path == major_catalog_path and isinstance(loaded[path], dict):
                        major_names = catalog_academic_names(loaded[path])
                except (OSError, ValueError) as exc:
                    if strict:
                        raise ValueError(f"Invalid source data in {path.name}") from exc
                    logger.warning("Unable to read or parse data file %s", path.name)
                    if self._snapshot is not None:
                        return self._snapshot
                    failed = True
            majors = {}
            for path in major_paths:
                if path == major_catalog_path:
                    continue
                raw = loaded.get(path)
                rows = items(raw, "majors", "plans")
                if isinstance(raw, dict) and not any(key in raw for key in ("items", "majors", "plans")):
                    rows = [raw]
                for row in rows:
                    plan = load_major(row, path.stem, today, raw)
                    if plan:
                        majors[plan.major_id] = plan
            (labs_raw, comps_raw, catalog_raw, outlets_raw, advancement, scholarships, entrepreneurship,
             directions_raw, all_advancement, party_youth_league, study_abroad, credit_rules,
             financial_aid, campus_calendar, taxonomy, military_service, policy_decoders, experiences_raw,
             graduate_raw, companies_raw, playbooks_raw,
             transfer_minor_honors, academic_rules_and_portals,
             certs_and_academic_integrity, baoyan_rules_and_campus_support) = (
                loaded.get(path) for path in catalog_paths
            )

            def load_rows(raw, key, convert):
                return [item for row in items(raw, key)
                        if (item := convert({**row, **provenance(row, today, raw)}))]

            graduate = validated(GraduateProgramsResponse, graduate_raw) if graduate_raw is not None else None
            playbooks = validated(CareerPlaybooksResponse, playbooks_raw) if playbooks_raw is not None else None
            companies = load_rows(companies_raw, "companies", lambda row: validated(YrdCompanyItem, row))
            if (graduate_raw is not None and not graduate or playbooks_raw is not None and not playbooks
                    or companies_raw is not None and (
                        not isinstance(companies_raw, dict) or not isinstance(companies_raw.get("companies"), list)
                        or len(companies) != len(companies_raw["companies"]))):
                if strict:
                    raise ValueError("Invalid structure in a v9.0 catalog")
                if self._snapshot is not None:
                    return self._snapshot
                failed = True
            for bundle, collection in ((graduate, "programs"), (playbooks, "playbooks")):
                if bundle:
                    bundle.stale_warning = provenance(bundle.model_dump(), today)["stale_warning"]
                    for row in getattr(bundle, collection):
                        row.stale_warning = provenance(row.model_dump(), today)["stale_warning"]
            if graduate:
                graduate.total = len(graduate.programs)
                graduate.colleges = list(dict.fromkeys(row.college for row in graduate.programs))

            experiences = experiences_raw if isinstance(experiences_raw, dict) else {}
            directory = items(experiences.get("college_directory_and_campuses"))
            campuses = {normalized_college(row["college"]): row for row in directory if row.get("college")}
            labs = load_rows(labs_raw, "labs", load_lab)
            for lab in labs:
                if entry := campuses.get(normalized_college(lab.college)):
                    lab.campus = entry.get("primary_campus", "")
                    lab.secondary_campuses = strings(entry.get("secondary_campuses"))
            competitions = load_rows(comps_raw, "competitions", load_competition)
            outlet_shards = {path: load_rows(loaded[path], "outlets", load_outlet) for path in deep_paths if path in loaded}
            outlet_counts = {path: len({row.outlet_id for row in rows}) for path, rows in outlet_shards.items()}
            invalid_outlets = False
            for path, count in outlet_counts.items():
                raw = loaded[path]
                rows = raw if isinstance(raw, list) else raw.get("outlets")
                if (not isinstance(rows, list) or len(rows) != len(outlet_shards[path])
                        or isinstance(raw, dict) and raw.get("total", len(rows)) != len(rows)):
                    invalid_outlets = True
            outlet_rows = [row for rows in outlet_shards.values() for row in rows] if outlet_shards else load_rows(outlets_raw, "outlets", load_outlet)
            outlets = list({row.outlet_id: row for row in outlet_rows}.values())
            major_root = loaded.get(major_catalog_path, {})
            major_rows = load_rows(major_root, "majors", lambda row: validated(CatalogMajorItem, row))
            catalog_fields = dict(major_root) if isinstance(major_root, dict) else {}
            catalog = validated(AllMajorsCatalogResponse, {**catalog_fields, "majors": major_rows, "total": len(major_rows)})
            minimums = DEEP_OUTLET_MINIMUMS if str(catalog_fields.get("version", "")).startswith("5.") else LEGACY_OUTLET_MINIMUMS
            invalid_catalog = (
                major_catalog_path in loaded and (
                    catalog is None or not isinstance(catalog_fields.get("majors"), list)
                    or len(major_rows) != len(catalog_fields["majors"])
                    or len({row.major_id for row in major_rows}) != len(major_rows)
                    or catalog_fields.get("total", len(major_rows)) != len(major_rows)
                    or any(row.has_detailed_dag and row.major_id not in majors for row in major_rows)
                    or any(outlet_counts.get(self.data_dir / name, 0) < minimum
                           for name, minimum in minimums.items())
                    or any(not (row.industry_sector and row.jd_core_requirements and row.typical_employers
                                and all(row.hard_skills_matrix.get(key) for key in
                                        ("must_have", "tools_and_frameworks", "bonus_skills", "campus_foundations")))
                           for row in outlets)
                )
                or any(outlet_counts.get(path, 0) < count for path, count in self._outlet_counts.items())
                or invalid_outlets
                or (credit_rules is not None or major_catalog_path in loaded) and not complete_credit_rules(credit_rules)
            )
            if invalid_catalog:
                logger.warning("Invalid structure in major catalog, outlet catalog, or credit rules")
                if self._snapshot is not None:
                    return self._snapshot
                failed = True
            catalog = catalog or AllMajorsCatalogResponse()
            if not catalog.majors and major_catalog_path not in loaded:
                rows = [CatalogMajorItem.model_validate({**plan.model_dump(),
                        "total_credits_reference": plan.total_credits_required}) for plan in majors.values()]
                catalog = AllMajorsCatalogResponse(majors=rows, total=len(rows),
                                                   colleges=list(dict.fromkeys(row.college for row in rows)))
            for row in catalog.majors:
                plan = majors.get(row.major_id)
                if plan:
                    fields = row.model_dump(include={
                        "core_courses_by_stage", "postgrad_exam_focus", "recommended_career_keywords",
                    })
                    for name in ("major_core_skills", "curriculum_highlights"):
                        if not getattr(plan, name):
                            fields[name] = getattr(row, name)
                    majors[row.major_id] = plan.model_copy(update=fields)
                else:
                    majors[row.major_id] = catalog_plan(row, catalog.university_wide_credit_rules_summary)
            majors_catalog = catalog
            direction_rows = load_rows(directions_raw, "directions", load_direction)
            direction_root = directions_raw if isinstance(directions_raw, dict) else {}
            directions = DirectionsCatalogResponse(
                version=str(direction_root.get("version", "3.0")), collected_at=str(direction_root.get("collected_at", "")),
                total=len(direction_rows), domain_groups=strings(direction_root.get("domain_groups")), directions=direction_rows,
            )
            freshness = Counter(verified_count=0, pending_count=0, stale_count=0)
            review_items = []

            def count(fields: dict, collection: str, record_id: str, title: str) -> None:
                freshness["verified_count" if fields["confidence_status"] == "已核实" else "pending_count"] += 1
                freshness["stale_count"] += fields["stale_warning"]
                try:
                    age = (today - date.fromisoformat(fields["collected_at"])).days
                except ValueError:
                    age = None
                reasons = []
                if fields["stale_warning"]:
                    reasons.append("stale")
                elif age is not None and age >= FRESHNESS_DAYS - REVIEW_LEAD_DAYS:
                    reasons.append("due_soon")
                if fields["confidence_status"] == "待核实":
                    reasons.append("pending_verification")
                if reasons:
                    review_items.append({**fields, "collection": collection, "record_id": record_id,
                                         "title": title, "age_days": age, "reasons": reasons})

            for collection, entries, id_field, title_field in (
                ("majors", majors.values(), "major_id", "major_name"),
                ("labs", labs, "lab_id", "lab_name"),
                ("competitions", competitions, "comp_id", "name"),
                ("outlets", outlets, "outlet_id", "title"),
                ("directions", direction_rows, "direction_id", "name"),
                ("graduate_programs", graduate.programs if graduate else [], "program_id", "program_name"),
                ("yrd_companies", companies, "company_id", "company_name"),
                ("career_playbooks", playbooks.playbooks if playbooks else [], "playbook_id", "title"),
            ):
                for entry in entries:
                    count(entry.model_dump(include=set(PROVENANCE)), collection,
                          getattr(entry, id_field), getattr(entry, title_field))
            if experiences:
                count(provenance(experiences, today), "experiences", "v6_experiences", "东吴学途互动体验")
            for row in directory:
                name = row.get("college", "")
                count(provenance({**row, "source_url": row.get("official_site_url")}, today, experiences),
                      "experiences", name, name)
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
                    count(provenance(row, today, catalog), "whitelist", str(item.index), item.name)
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

            def policy_tree(value, parent=None, *, path=""):
                if isinstance(value, list):
                    return [policy_tree(row, parent, path=f"{path}[{index}]") for index, row in enumerate(value)]
                if not isinstance(value, dict):
                    return value
                children = {key: f"{path}.{key}" for key in value}
                if value and all(isinstance(child, (dict, list)) for child in value.values()):
                    return {key: policy_tree(child, parent, path=children[key]) for key, child in value.items()}
                row = with_aliases(value, source_url=("official_url", "url", "platform_url"))
                fields = provenance(row, today, parent)
                if any(key in row for key in PROVENANCE[:3]):
                    title = next((row[key] for key in ("title", "name", "module_title", "section_title")
                                  if isinstance(row.get(key), str)), path)
                    count(fields, "policies", path, title)
                return {**{key: policy_tree(child, fields, path=children[key]) for key, child in value.items()}, **fields}

            def policy_group(raw, key):
                if isinstance(raw, list):
                    return {"items": policy_tree(items(raw, key, "policies"), path=key)}
                if key == "financial_aid" and isinstance(raw, dict):
                    summary = raw.get("detailed_summary")
                    if isinstance(summary, dict) and isinstance(summary.get("stacking_matrix"), list):
                        # Give the new table the same section shape and deep link as the aid modules.
                        matrix = {"module_title": "奖助项目兼得规则", "stacking_matrix": summary["stacking_matrix"]}
                        raw = {**raw, "detailed_summary": {**summary, "stacking_matrix": matrix}}
                return policy_tree(raw, path=key) if isinstance(raw, dict) else {}

            if isinstance(all_advancement, dict) and "sections" in all_advancement and not isinstance(all_advancement["sections"], dict):
                logger.warning("Invalid structure in all_advancement_policies_suda.json: sections must be a dict")
                failed = True
                if self._snapshot is not None:
                    return self._snapshot
                all_advancement = {}
            groups = {
                "advancement": advancement, "entrepreneurship": entrepreneurship, "all_advancement": all_advancement,
                "party_youth_league": party_youth_league, "study_abroad": study_abroad,
                "curriculum_credit_rules": credit_rules, "financial_aid": financial_aid,
                "campus_calendar": campus_calendar, "military_service": military_service,
                "policy_decoders": policy_decoders,
                "transfer_minor_honors": transfer_minor_honors,
                "academic_rules_and_portals": academic_rules_and_portals,
                "certs_and_academic_integrity": certs_and_academic_integrity,
                "baoyan_rules_and_campus_support": baoyan_rules_and_campus_support,
            }
            scholarships_root = scholarships if isinstance(scholarships, dict) else {}
            policies = PoliciesBundle(
                **{key: policy_group(raw, key) for key, raw in groups.items()},
                scholarships=policy_tree(items(scholarships, "scholarships", "policies"), scholarships, path="scholarships"),
                scholarships_note=str(scholarships_root.get("note", "")),
                graduate_programs=graduate.model_dump() if graduate else {},
                scholarships_meta=policy_tree({
                    name: scholarships_root[name]
                    for name in ("policy_highlights", "detailed_summary", "note")
                    if name in scholarships_root
                }, scholarships_root, path="scholarships_meta") if scholarships_root else {},
                metadata={
                    key: provenance(with_aliases(raw, source_url=("official_url", "url")) if isinstance(raw, dict)
                                    else {}, today)
                    for key, raw in {**groups, "scholarships": scholarships,
                                     "graduate_programs": graduate_raw if graduate else None}.items() if raw
                },
            )
            snapshot = DataSnapshot(
                majors, labs, competitions, outlets, whitelist, policies, dict(freshness), directions,
                majors_catalog, taxonomy if isinstance(taxonomy, dict) else {}, experiences,
                sorted(review_items, key=lambda row: (
                    "stale" not in row["reasons"], "due_soon" not in row["reasons"],
                    -(row["age_days"] or 0), row["collection"], row["record_id"],
                )), yrd_companies=companies,
                career_playbooks=playbooks.model_dump(exclude={"matched_playbook"}) if playbooks else {},
            )
            if self._snapshot is not None and major_catalog_path in self._signature[1]:
                previous = self._snapshot
                if (any(path not in loaded for path in {major_catalog_path, *catalog_paths, *deep_paths} & self._signature[1].keys())
                        or any(len(current) < len(old) for current, old in (
                            (majors_catalog.majors, previous.majors_catalog.majors), (labs, previous.labs),
                            (competitions, previous.competitions), (direction_rows, previous.directions.directions),
                            (whitelist.items, previous.whitelist.items), (policies.scholarships, previous.policies.scholarships),
                            (policies.graduate_programs.get("programs", []), previous.policies.graduate_programs.get("programs", [])),
                            (companies, previous.yrd_companies),
                            (snapshot.career_playbooks.get("playbooks", []), previous.career_playbooks.get("playbooks", [])),
                        )) or any(not getattr(policies, field) for field in previous.policies.metadata)
                        or previous.intent_taxonomy and not snapshot.intent_taxonomy
                        or previous.experiences.keys() - snapshot.experiences.keys()):
                    logger.warning("Incomplete catalog reload; retaining previous snapshot")
                    return previous
            if not failed:
                self._snapshot, self._signature = snapshot, signature
                self._outlet_counts = outlet_counts
            elif strict:
                raise ValueError("Source data could not be loaded as a complete snapshot")
            return snapshot
