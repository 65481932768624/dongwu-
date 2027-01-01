"""Turn-local checks. No catalog-wide numerical grounding or response substitution."""
from __future__ import annotations

import re
from time import perf_counter
from urllib.parse import urlsplit

from ...core.agent_schemas import RedlineAudit, RedlineNotice
from ...core.guardrail import (
    ADVISOR_TERMS, EMAIL, INVISIBLE, SALARY_REDACTION, Guardrail, is_public_campus_email, normalized_text,
)

_EMAIL_NOTE = "（公开邮箱请以学院官网为准）"
_URL_NOTE = "（请以官方页面为准）"
_POLICY_NOTE = "请注意，本轮政策依据不足以保证推免或免修结果，具体条件和审批结果请以学院当年正式通知为准。"
_URL = re.compile(r"""https?://[^\s，。；、！？（）\[\]<>"')\u3400-\u9fff]+""", re.I)
_DOCUMENT = re.compile(r"(?<!\d)\d{17}[\dxX](?!\d)")
_ACADEMIC = ADVISOR_TERMS | {"周二", "周四", "李代数", "李群", "高代", "高数", "张量积", "傅里叶"}
_CITE = re.compile(r"\[(E\d+)\]", re.I)
_AID = re.compile(r"(?:励志奖学金|奖学金|助学金|困难补助|学费补偿|学费代偿|资助标准)"
                  r"(?:标准|每人|每学年|每年|每月|发放|为|是|约|[\s:：])*(\d[\d,.]*\s*万?元(?:/(?:学年|年|月))?)")
# Bound common pay expressions before applying the shared, clause-level filter.
_PAY = re.compile(
    r"(?:月薪|年薪|日薪|时薪|起薪|薪资|薪酬|工资|总包|年包|月包|签字费|签约金|绩效奖金|实习补贴|入职奖金|商业报酬"
    r"|(?<!算力)(?:补贴|津贴|奖金|提成)|到手|月入|年入|税前|税后)"
    r"(?:大约|大概|约|为|是|可达|在|每月|每年|每天|[\s:：])*(?:[¥￥$]\s*)?\d[\d,.]*(?:\s*[kKwW千万元块])?"
    r"(?:\s*[-~至到–—]\s*\d[\d,.]*\s*[kKwW千万元块]?)?(?:元|人民币)?(?:[/每](?:小时|月|年|天))?"
)
_PROBABILITY = re.compile(r"(?:保研|推免|录取|上岸)(?:成功|通过)?(?:的)?(?:概?率|概率|几率|可能性|把握)\s*(?:为|约|是|高达|达到|[:：])*\s*(?:\d+(?:\.\d+)?\s*[%％]?|百分之[一二三四五六七八九十百]+|[一二三四五六七八九十]成)|\d+(?:\.\d+)?\s*[%％]\s*(?:的)?(?:概率|几率|把握)(?:获得|能|可以)?(?:保研|推免|录取|上岸)")
_ABSOLUTE = re.compile(
    r"(?:自动|直接|保证|保底|包|必定|一定|肯定|无条件|必然|百分百|100%)"
    r"(?:就能|能|可以|获得|获取|拿到|享有|被|成功|通过|可|会|你|给你)*(?:保研|推免|保送|免修|免考)"
    r"|(?:保研|推免|保送|免修|免考)(?:一定|必定|百分百|100%)(?:成功|通过|获批)"
    r"|(?:内部关系|内部通道|内部名额|走后门).{0,8}(?:保研|推免|免修)"
)
_DENIAL = re.compile(r"(?:不代表|不意味着|不等于|未查到|没有|无法|不会|不能|不得|不可|并非|禁止|不)"
                     r"(?:就|能|可以|有|相关|政策|证据|规定)*$")


def _claims(text):
    for clause in re.split(r"[,。!?\n;]", normalized_text(_CITE.sub("", text))):
        clause = re.sub(r"\s+", "", clause)
        if any(not _DENIAL.search(clause[:m.start()]) for m in _ABSOLUTE.finditer(clause)):
            yield clause


def public_lab_email(row):
    """Only directory evidence is eligible, never an address from conversation history."""
    if row.get("entity_type", "lab") != "lab" or row.get("confidence_status", "已核实") != "已核实":
        return ""
    address = row.get("public_email") or ""
    if EMAIL.fullmatch(address) and is_public_campus_email(address):
        return address
    return ""


def audit_redlines(text: str, evidence: list[dict], guardrail: Guardrail, *, final=True) -> tuple[str, RedlineAudit]:
    start = perf_counter()
    notices = {}

    def notice(code, message, action="局部替换"):
        notices[code] = RedlineNotice(code=code, message=message, action_taken=action,
                                     severity="warning" if code == "POLICY_GUARANTEE" else "info")

    urls = {row.get("source_url") for row in evidence}
    emails = {public_lab_email(row).casefold() for row in evidence}
    eids = {row.get("eid", f"E{i}") for i, row in enumerate(evidence, 1)}
    policies = [str(row.get("snippet", "")) + "\n" + str(row.get("official_policy_text", ""))
                for row in evidence if row.get("entity_type") == "policy"
                and row.get("confidence_status", "已核实") == "已核实"]

    # Placeholders cannot be forged by supplying their literal text.
    marker = "\ue000"
    while marker in text:
        marker += "\ue001"
    protected = {}

    def protect(value):
        key = f"{marker}{len(protected)}\ue002"
        protected[key] = value
        return key

    def url(match):
        raw = match[0]
        link = raw.rstrip(".,;:")
        suffix = raw[len(link):]
        if guardrail.filter_url(link, audit=False)[1]:
            host = urlsplit(link).hostname or ""
            if host == "suda.edu.cn" or host.endswith(".suda.edu.cn") or link in urls:
                return protect(link) + suffix
        notice("UNVERIFIED_URL", "已移除本轮未核实的外部链接。")
        return protect(_URL_NOTE) + suffix

    def email(match):
        if match[0].casefold() in emails:
            return protect(match[0])
        notice("UNVERIFIED_EMAIL", "请从学院官网核对公开邮箱。")
        return protect(_EMAIL_NOTE)

    def aid(match):
        if any(match[1] in policy for policy in policies):
            return protect(match[0])
        return match[0]

    def citation(match):
        if match[1].upper() in eids:
            return match[0]
        notice("INVALID_CITATION", "已移除本轮证据范围外的编号。", "删除编号")
        return ""

    cleaned = _CITE.sub(citation, INVISIBLE.sub("", text).replace("＠", "@"))
    cleaned, predictions = _PROBABILITY.subn("无法据此预测个人结果", cleaned)
    if predictions:
        notice("UNVERIFIED_PROBABILITY", "已移除未经核实的个人结果预测。")
    cleaned = _URL.sub(url, cleaned)
    cleaned = EMAIL.sub(email, cleaned)
    cleaned = _AID.sub(aid, cleaned)
    cleaned, documents = _DOCUMENT.subn("[已脱敏证件号]", cleaned)
    cleaned, pay = _PAY.subn(SALARY_REDACTION, cleaned)
    def filter_sentence(sentence):
        return guardrail.filter_text(sentence, audit=False, preserve_scholarship=True,
                                     structured_names=_ACADEMIC)[0]

    # NFKC in the shared filter can change punctuation when it redacts a field.
    # Limit that normalization to the affected sentence.
    filtered = "".join(filter_sentence(part) for part in re.split(r"(?<=[。！!\r\n])", cleaned) if part)
    if documents or (filtered != cleaned and "[已脱敏" in filtered):
        notice("PII", "已隐藏个人信息。")
    if pay or (filtered != cleaned and SALARY_REDACTION in filtered):
        notice("COMMERCIAL_PAY", "已隐藏商业报酬信息。")
    if protected:
        filtered = re.sub(marker + r"\d+\ue002", lambda m: protected[m[0]], filtered)
    verified = {claim for policy in policies for claim in _claims(policy)}
    warning = final and bool(set(_claims(filtered)) - verified)
    if warning:
        notice("POLICY_GUARANTEE", "本轮未查到支持绝对承诺的政策。", "追加政策说明")
        if _POLICY_NOTE not in filtered:
            filtered += "\n\n" + _POLICY_NOTE
    return filtered, RedlineAudit(
        status="warning" if warning else "sanitized" if notices else "passed",
        notices=list(notices.values()), guardrail_passed=not notices,
        checked_evidence_count=len(evidence), latency_ms=(perf_counter() - start) * 1000,
    )


def clean_input(value, guardrail, aliases=(), depth=0):
    """Scrub user-controlled JSON, including keys and numeric identifiers."""
    if depth > 16:
        raise ValueError("Nested payload too deep")
    if isinstance(value, str):
        text = _DOCUMENT.sub("[已脱敏证件号]", INVISIBLE.sub("", value))
        text = _PAY.sub(SALARY_REDACTION, text)
        return guardrail.filter_text(text, structured_names=_ACADEMIC if text.strip() in _ACADEMIC else aliases,
                                     preserve_scholarship=True)[0]
    if isinstance(value, list):
        return [clean_input(v, guardrail, aliases, depth+1) for v in value]
    if isinstance(value, dict):
        return {k: clean_input(v, guardrail, aliases, depth+1) for k, v in value.items()
                if re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]{0,79}", k)
                and not re.fullmatch(
                    r"(?:system(?:_?prompt)?|reasoning_?content|hidden|password|passwd|secret(?:_?key)?|api_?key|"
                    r"(?:access|auth|refresh)_?token|token|salary|wage|pay|__proto__|constructor|prototype)",
                    k, re.I)}
    if isinstance(value, (int, float)) and abs(value) >= 10_000_000:
        return "[已脱敏编号]"
    return value
