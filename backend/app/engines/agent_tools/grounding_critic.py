"""Bounded, deterministic checks on generated text. Never log raw violations."""
from functools import lru_cache
import re
from time import perf_counter
from unicodedata import normalize

from ...core.agent_schemas import GroundingAudit, GroundingIssue
from ...core.guardrail import Guardrail, normalized_text
from .registry import NUMBER, TurnEvidenceWhitelist, numbers

EMAIL = re.compile(r"[\w.+-]*[a-zA-Z0-9._%+-]@[\w.-]+\.[A-Za-z]{2,}", re.ASCII)
CITE = re.compile(r"https?://[^\s，。；、！？（）\[\]<>\"')]+|\[E\d+\]", re.I)
NAMED = re.compile(r"(导师|教授|指导教师|课题组|实验室)\s*(?:[:=]|是|为)\s*([\u3400-\u9fffA-Za-z·]{2,32})")
MENTOR = re.compile(r"([\u3400-\u9fff]{2,4}?)(副教授|教授|老师|导师|课题组)")
COMMON = re.compile(r"(?:任课|专业|授课|学院|指导|辅导员|联系|咨询|各位|这位|目标|相关|不同|对口|合适|加入|筛选|苏大|推荐|了解|科研|研究生|报考|选择|校内|匹配|心仪|研究|所在|这个|一个|的)$")


class CatalogEntityIndex:
    """Prefix trie scans once, independent of catalog size per character."""
    def __init__(self, docs):
        self.advisor_names = frozenset(d["advisor_name"] for d in docs if isinstance(d.get("advisor_name"), str) and d["advisor_name"])
        self.trie = {}
        for d in docs:
            if not isinstance(d.get("title"), str) or d.get("doc_type") not in ("lab", "major", "outlet", "company", "competition"):
                continue
            self.insert(d["title"], "entity")
        for name in self.advisor_names:
            if 2 <= len(name) <= 6:
                self.insert(name, "advisor")

    def insert(self, word, kind):
        node = self.trie
        for c in normalize("NFKC", word):
            node = node.setdefault(c, {})
        node[""] = (word, kind)

    @classmethod
    @lru_cache(maxsize=4)
    def from_store(cls, store):
        return cls(store.docs)

    @classmethod
    def from_snapshot(cls, data):
        docs = [{"doc_type": "lab", "title": r.lab_name, "advisor_name": r.advisor_name} for r in data.labs]
        for kind, rows, field in (("major", data.majors.values(), "major_name"), ("outlet", data.outlets, "title"),
                                  ("company", data.yrd_companies, "company_name"), ("competition", data.competitions, "name")):
            docs += [{"doc_type": kind, "title": getattr(r, field)} for r in rows]
        return cls(docs)

    def matches(self, text):
        i = 0
        while i < len(text):
            node, j, found = self.trie, i, None
            while j < len(text) and text[j] in node:
                node = node[text[j]]
                j += 1
                if "" in node:
                    found = (j, *node[""])
            if found:
                yield i, *found
                i = found[0]
            else:
                i += 1


class GroundingCritic:
    def __init__(self, catalog, guardrail=None):
        self.catalog = catalog
        self.guardrail = guardrail or Guardrail()

    def check(self, text: str, allowed: TurnEvidenceWhitelist, user_text=""):
        start = perf_counter()
        issues = []
        approved = []
        original = text
        # Student assertions never authorize facts, including when repeated verbatim.
        text = normalized_text(text)
        verified = allowed.numbers
        sources = "\n".join(normalize("NFKC", s) for s in allowed.entities | allowed.snippets)

        def issue(code, severity, action):
            issues.append(GroundingIssue(code=code, severity=severity, span="[已隐去]", action_taken=action))

        def email(match):
            if match[0].lower() in allowed.emails:
                approved.append(match[0])
                return f"\ue000{len(approved)-1}\ue001"
            issue("FABRICATED_EMAIL", "critical", "移除未核实邮箱")
            return "（联系邮箱请以学院官网为准）"

        def cite(m):
            if m[0] in allowed.urls or m[0][1:-1] in allowed.eids and m[0].startswith("["):
                return m[0]
            issue("INVALID_CITATION", "minor", "移除无效引用")
            return ""

        def number(m):
            if numbers(m[0]) <= verified:
                return m[0]
            issue("UNVERIFIED_NUMBER", "minor", "移除无依据的数值")
            return "（具体数值以当年通知为准）"

        def named(m):
            label, name = m.groups()
            if label in ("课题组", "实验室"):
                if name in allowed.labs:
                    return m[0]
                issue("UNGROUNDED_ENTITY", "major", "移除证据外条目")
                return "相关方向"
            if name in allowed.advisors:
                return m[0]
            issue("INVENTED_ADVISOR", "major", "改用目录证据")
            return "校内教师"

        def mentor(m):
            name = m[1]
            if m[0] in sources or COMMON.search(name) or any(name.endswith(w) for w in allowed.advisors):
                return m[0]
            issue("INVENTED_ADVISOR", "major", "改用目录证据")
            return "校内教师"

        text = CITE.sub(cite, EMAIL.sub(email, text.replace("\ue000", "").replace("\ue001", "")))
        text = NAMED.sub(named, text)
        chunks, end = [], 0
        for i, j, name, kind in self.catalog.matches(text):
            chunks.append(text[end:i])
            end = j
            if kind == "advisor" and name not in allowed.advisors:
                issue("UNGROUNDED_ADVISOR", "major", "移除本轮证据外的导师")
                chunks.append("相关")
            elif (kind == "entity" and name not in allowed.entities and text[i:j] not in sources):
                issue("UNGROUNDED_ENTITY", "minor", "移除未引证条目")
                chunks.append("相关方向")
            else:
                chunks.append(text[i:j])
        text = "".join(chunks) + text[end:]
        text = NUMBER.sub(number, MENTOR.sub(mentor, text))
        text, clean = self.guardrail.filter_fields(text)
        if not clean:
            issue("COMPLIANCE_REDACTED", "critical", "隐去敏感内容")
        for i, address in enumerate(approved):
            text = text.replace(f"\ue000{i}\ue001", address)
        if sum(i.code == "UNVERIFIED_NUMBER" for i in issues) >= 2:
            next(i for i in issues if i.code == "UNVERIFIED_NUMBER").severity = "major"
        major = any(i.severity == "major" for i in issues) or sum(i.code == "UNGROUNDED_ENTITY" for i in issues) > 2
        if major:
            self.guardrail.flag_ungrounded_output()
        return (text if issues else original), GroundingAudit(
            status="fallback_evidence" if major else "patched_locally" if issues else "passed",
            guardrail_passed=not any(i.severity == "critical" for i in issues),
            checked_evidence_count=len(allowed.eids), issues=issues,
            critic_latency_ms=(perf_counter()-start)*1000)
