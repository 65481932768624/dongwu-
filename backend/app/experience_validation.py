"""Validate the v7 catalog against the same nested contract as the client."""
import json
import math
from pathlib import Path

CONTRACT = json.loads(Path(__file__).with_name("experience_v7_contract.json").read_text(encoding="utf-8"))


def matches(value, rule) -> bool:
    if rule == "text":
        return isinstance(value, str) and bool(value.strip())
    if rule == "number":
        return (type(value) is int and abs(value) <= 2**53 - 1) or (type(value) is float and math.isfinite(value))
    if isinstance(rule, str):
        return matches(value, CONTRACT[rule])
    if isinstance(rule, list):
        child_rule, minimum, *maximum = rule
        return (isinstance(value, list) and len(value) >= minimum and (not maximum or len(value) <= maximum[0])
                and all(matches(child, child_rule) for child in value))
    if "$enum" in rule:
        return any(type(value) is type(option) and value == option for option in rule["$enum"])
    if not isinstance(value, dict):
        return False
    fields = {key.rstrip("?"): (child_rule, key.endswith("?"))
              for key, child_rule in rule.items() if not key.startswith("$")}
    return (
        (not rule.get("$closed") or value.keys() <= fields.keys())
        and all(matches(value[key], child_rule) if key in value else optional
                for key, (child_rule, optional) in fields.items())
        and ("$oneOf" not in rule or any(matches(value, arm) for arm in rule["$oneOf"]))
    )


def complete_experiences(value) -> bool:
    return matches(value, "Experience") and sum(
        row["mode"] == "quick" for row in value["persona_quiz"]["questions"]
    ) == 8
