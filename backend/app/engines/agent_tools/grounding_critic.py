"""Bounded, deterministic checks on generated text. Never log raw violations."""
from functools import lru_cache
import re
from time import perf_counter
from unicodedata import normalize

from ...core.agent_schemas import GroundingAudit, GroundingIssue
from ...core.guardrail import Guardrail, normalized_text
from .fallback_router import ADVICE, exact_hours
from .registry import NUMBER, TurnEvidenceWhitelist, numbers

EMAIL = re.compile(r"[\w.+-]*[a-zA-Z0-9._%+-]@[\w.-]+\.[A-Za-z]{2,}", re.ASCII)
CITE = re.compile(r"https?://[^\s，。；、！？（）\[\]<>\"')]+|\[E\d+\]", re.I)
NAMED = re.compile(r"(导师|教授|指导教师|课题组|实验室)\s*([:=]|是|为)\s*([\u3400-\u9fffA-Za-z·]{2,32})")
ADVISOR_SUFFIX = re.compile(r"(?:副教授|教授|副研究员|助理研究员|研究员|讲师|老师|导师|课题组|团队)$")
ADVISOR_TITLE_CHECK = re.compile(r"([\u3400-\u9fff]{2,4}?)(副教授|教授|副研究员|助理研究员|研究员|讲师)")
SURNAME_PATTERN = (
    r"(?:欧阳|司马|上官|诸葛|端木|慕容|皇甫|尉迟|令狐|东方|南宫|夏侯|公孙|长孙|宇文|鲜于|独孤|西门|闻人|赫连|轩辕|钟离"
    r"|[王李张刘陈杨黄赵吴周徐孙马朱胡郭何高林罗郑梁谢宋唐许韩冯邓曹彭曾肖田董袁潘于蒋蔡余杜叶程苏魏吕丁任沈姚卢姜崔钟谭陆汪范金石廖贾夏韦付方白邹孟熊秦邱江尹薛闫段雷侯龙史陶黎贺顾毛郝龚邵万钱严覃武戴莫孔汤康施牛樊葛邢齐乔伍庞颜倪庄聂章鲁岳翟殷詹申欧兰焦俞柳甘祝宁舒阮柯纪梅童凌毕季裴霍涂苗谷盛曲翁冉骆辛靳柴蒙鲍华喻祁蒲房滕屈饶解牟艾尤穆农司卓吉缪项芦麦褚娄窦戚岑景党宫费卜晏席卫米柏宗瞿桂佟应臧闵苟邬边卞姬仇栾隋商刁沙荣巫寇桑郎甄丛仲虞敖巩佘池查麻苑迟邝匡鞠惠荆冀郁胥班储栗燕楚鄢劳谌奚皮粟冼蔺楼盘厉伊仝郜雍])"
)
MENTOR = re.compile(
    rf"(^|[^\u3400-\u9fff]|[的是为和与及向给找问看查把将由被让请叫当按据以在从或等跟对系荐选约访联同随询见谈])"
    rf"({SURNAME_PATTERN}[\u3400-\u9fff]{{1,2}}?)(副教授|教授|副研究员|助理研究员|研究员|讲师|老师|导师|课题组)"
)
COMMON = re.compile(
    r"(?:[的是为和与及向给找问看查把将由被让请叫当按据以在从或等这那该某各每些个位几哪谁不未无非也都才就再又还只仅可能回会要需应须想先更最很太而但却并且故因之们里中内外有跟对]"
    r"|任课|专业|授课|学院|指导|辅导员|联系|咨询|各位|这位|目标|相关|不同|对口|合适|加入|筛选|苏大|推荐|了解|科研|研究生|报考|选择|校内|匹配|心仪|研究|所在|这个|一个|已核验|未核验|核验"
    r"|所有|全部|其他|其余|另外|上述|以上|以下|这些|那些|那个|多个|几个|两个|三个|四个|五个|每个|各个|哪位|那位|每位|某位|一位|两位|三位|四位|五位|几位|多名|几名|两名|三名|一名|哪些|哪个|若干|几家|多家|每家|各家|不少|很多|许多|部分|少数|多数|大多|大量|少量|任何|一切"
    r"|本院|同院|跨院|校外|本校|学校|院系|大学|全校|高校|高水平|高阶|企业|行业|产业|官方|公开|目录|对应|候选|备选|首选|意向|潜力|热门|冷门|核心|主力|重点|方向|领域|邻近|衔接|具体|同类|类似|一般|普通|常规|通用|传统|主流|顶尖|顶级"
    r"|学科|学业|学术|实验|课题|项目|论文|毕业|本科|本科生|硕士|硕士生|博士|博士生|硕博|高年级|低年级|保研|推免|考研|直博|联培|青年|年轻|资深|一线|优秀|知名|主讲|带队|带教|班主任|导师制|课程|专业课|通识课|实验课|教务|学工|行政|竞赛|双创|大创|实习|兼职|专任|兼任|外聘|客座|特聘"
    r"|请教|沟通|对接|查询|挑选|进入|申请|拜访|约见|发给|抄送|确认|核实|通知|公告|招生|招募|招收|接收|开放|欢迎|支持|鼓励|看重|注重|强调|偏好|倾向"
    r"|只有|仅有|现有|已有|没有|暂无|兼顾|留在|待在|适合|适配|寻找|找到|涉及|涵盖|包含|包括|提到|列出|给出|提供|查到|检索到|命中|覆盖|专注|聚焦|从事|偏重|偏向|主攻|深耕|挂靠|所属|依托|来自|属于|面向|针对|跟进|跟着|跟随|浏览|查看|对比|对照|参观|关注|筛选出|区分"
    r"|信息|名单|列表|主页|邮箱|简介|情况|意见|建议|回复|反馈|要求|标准|说明|直接|间接|精准|潜在"
    r"|视觉|图形|渲染|重建|感知|光学|成像|驾驶|智能|人工|机器|深度|学习|模型|算法|网络|系统|安全|芯片|电路|材料|纳米|化学|物理|数学|生物|医学|临床|药学|法学|金融|经济|管理|人文|语言|交叉|前沿|计算|数据|软件|信息|通信|电子|机电|能源|环境|建筑|纺织|音乐|体育|教育|传媒|心理|艺术|设计|三维|二维|多模态|具身|自动|控制|量子|光子|传感|声学)$"
)
PERSONAL = re.compile(r"(?:你是|我是|你就读于?|就读于?|本人(?:是)?|作为|你的专业是|你所在的|你目前是)\s*(?:大[一二三四五]的?)?$")
RULE = re.compile("免修|免考|认定|公示|请假|规定|要求|限时|时限|面试|保研|推免|学分|截止|期限|申请|招生|政策|录取|奖学|毕业|实习|学费|上限|下限")
HARD_RULE = re.compile("免修|免考|认定|公示|请假|规定|要求|限时|时限|面试|保研|推免|学分|截止|期限|申请|招生|政策|录取|奖学|毕业|实习|学费")
STUDY_ACTION_VERB = re.compile(r"\s*(?:学|复现|读|阅读|浏览|查看|检索|了解|对照|对比|复盘|看论文|查证|核对|核实|拆解|搭建|运行|配置|调试|调研|联系|撰写|总结|梳理|入门|刷题|实操|跟进|跑通|测试|备考|准备|做|练|练习|手写|编写|实现|训练|调参|记录|回顾|预习|复习|推进|完成|整理|实验|研究|探索)")
MAJOR_ORG_SUFFIX = re.compile(r"^(?:学院|学部|系|研究院|研究所|中心|实验室|课题组)")
WAIVER_CLAIM = re.compile(r"免修|免考|可免|无需修|不用修|直接认定|免试|破格|特批")
STATUS_AFTER_COLON = re.compile(r"^(?:暂未|没有|未查到|本轮|目前|通用|暂无|建议|主要|重点|方向|不涉及|无直接|详见|请以)")
DURATION = re.compile(r"(\d+(?:\.\d+)?)\s*(天|分钟|个?小时)")
TITLE = re.compile("副教授|教授|副研究员|研究员|讲师|助理研究员")


def claim_at(text, start, end):
    left = re.split(r"[，,。；;！!？?\n]", text[:start])[-1]
    right = re.split(r"[，,。；;！!？?\n]", text[end:])[0]
    return left, right


def normalized_name(text):
    return re.sub(r"[\s“”「」‘’\"'《》]", "", normalize("NFKC", text)).casefold()


def lab_names(title):
    return {normalized_name(n) for n in [title, *re.findall(r"[（(]([^()（）]+)[）)]", title)]}


CODE = re.compile(r"(?:(?:报名|招生|项目|专业|报考|录取)的?|直博[^。!?;]{0,16})(?:代|编)码")
LAB_ID = re.compile(r"lab[_-]?id|编号|(?:核验|验证|目录|官方|认证|课题组|实验室|团队|内部)(?:过|的|中|里|对应)*(?:id|代码)", re.I)
HONOR = re.compile("杰青|院士|长江(?:学者)?|优青|杰出青年|优秀青年")
ADMISSION = r"(?:保研|推免|保送)"
CHANNEL = r"(?:内部(?:关系|渠道|通道|名额|途径)|托关系|靠关系|走关系|内定|后门|特殊渠道)"
GUARANTEE = re.compile(
    rf"(?:自动|直接|保证|保底|包|必定|一定|无条件|破格免审|百分百|100%)(?:就能|能|可以|获得|获取|拿到|享有|被|成功)*{ADMISSION}"
    rf"|{CHANNEL}.{{0,10}}{ADMISSION}|{ADMISSION}.{{0,8}}{CHANNEL}|内部{ADMISSION}(?:通道|渠道|名额)"
    rf"|免试直升|(?:(?:拿|获|得).{{0,12}}奖|等奖|金奖|银奖|冠军)后?(?:保送|(?:便|就|即|可|能|一定|直接|自动)"
    rf"(?:可|以|能|获得|拿到|自动|直接)*{ADMISSION}(?!加分))")
DENIAL = re.compile(r"(?:不代表|不意味着|不等于|未查到|不存在|(?<!有)没有|无法|不会|不能|不得|不可|并非|禁止|不)(?:就|能|可以|有|所谓的)?$")
MISMATCH = {"competition": "往届赛题|校内选拔|参赛|备赛|赛题|比赛检验",
            "lab": "复现论文|一篇论文|联系导师|进组|接收本科生|科研兴趣",
            "company": "通勤时间|当季开放岗位", "grad": "初试科目|跨考条件",
            "outlet": "录用标准|学历偏好|面试轮次"}


def guarantee_claims(text):
    """Compare complete assertions, keeping award conditions attached to their outcome."""
    claims = set()
    for sentence in re.split(r"[。!?;\n\x1e]", normalized_text(text)):
        sentence = normalized_name(re.sub(r"\[E\d+\]", "", sentence, flags=re.I))
        sentence = re.sub(r",(?=就|即|便|则)", "", sentence)
        for clause in sentence.split(","):
            if any(not DENIAL.search(clause[:m.start()]) for m in GUARANTEE.finditer(clause)):
                claims.add(re.sub(r"^(?:请问|听说|据说|苏大|苏州大学|是不是|是否)+|[吗呢]+$", "", clause))
    return claims


def repair_synthesis(reply, cards, evidence, requested, quantities=None):
    by_id = {e.eid: e for e in evidence}
    for card in cards:
        rows = [by_id[k] for k in card.evidence_ids if k in by_id]
        if not rows or len({e.entity_type for e in rows}) != 1:
            continue
        kind = rows[0].entity_type
        text = " ".join([card.fit_for, card.upside, card.risk_warning])
        if kind in ADVICE and any(k != kind and re.search(pattern, text) for k, pattern in MISMATCH.items()):
            card.option_title = rows[0].title[:80]
            card.fit_for, card.upside, card.risk_warning = ADVICE[kind]
    reply = re.sub(r"^\[已脱敏姓名\][,，\s]*", "", reply)
    reply = re.sub(r"[（(]\s*(E\d+)\s*[）)]", r"[\1]", reply)
    reply = re.sub(r"\[([^\[\]\n]{1,100})\[(E\d+)\]\]", r"\1 [\2]", reply)
    reply = re.sub(r"\[卡片\d+\][：:]\s*", "", reply)
    for e in evidence:
        if not e.title or f"[{e.eid}]" in reply:
            continue
        # Allow spacing variants, but never infer citations from a fuzzy name.
        alias = e.title.split("（")[0] if e.entity_type == "competition" else e.title
        title = r"\s*".join(map(re.escape, alias.split()))
        reply = re.sub(title, lambda m: f"{m[0]} [{e.eid}]", reply, count=1)
    for kind in requested:
        hits = [e for e in evidence if e.entity_type == kind]
        count = (quantities or {}).get(kind) or int(len(requested) > 1)
        missing = [e for e in hits if f"[{e.eid}]" not in reply]
        needed = count - (len(hits) - len(missing))
        if needed > 0 and missing:
            reply += "\n\n也可以看看" + "、".join(f"{e.title} [{e.eid}]" for e in missing[:needed]) + "。"
    return reply, cards


class CatalogEntityIndex:
    """Prefix trie scans once, independent of catalog size per character."""
    def __init__(self, docs):
        self.advisor_names = frozenset(d["advisor_name"] for d in docs if isinstance(d.get("advisor_name"), str) and d["advisor_name"])
        self.lab_ids = {alias: d["lab_id"] for d in docs if d.get("doc_type") == "lab" and d.get("lab_id") and isinstance(d.get("title"), str)
                        for alias in lab_names(d["title"])}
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
        docs = [{"doc_type": "lab", "title": r.lab_name, "advisor_name": r.advisor_name, "lab_id": r.lab_id if r.confidence_status == "已核实" else ""} for r in data.labs]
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

    def verify_claim(self, text, registry):
        """Exact verification is independent of fuzzy retrieval and model availability."""
        msg = normalized_name(text)
        if CODE.search(msg) and re.search("医院|学院|大学|研究院|研究所|中心|机构|学校", msg):
            programs = registry.data.policies.graduate_programs.get("programs", [])
            for row in programs:
                college = normalized_name(row["college"])
                program = normalized_name(row["program_name"])
                if (college and college in msg and program in msg and row.get("program_code")
                        and row.get("confidence_status") == "已核实"
                        and not re.search("医院|学院|大学|研究院|研究所|中心", msg.replace(college, "").replace("苏州大学", ""))
                        and not re.search("直博|5[+]3|本硕", msg)):
                    return "direct_answer", f"{row['college']}{row['program_name']}的专业代码为 {row['program_code']}，报名时请核对当年目录。"
            return "refuse", "现有公开资料中未查到该机构/项目的核验记录及报名代码，无法确认或提供。"
        if LAB_ID.search(msg) and re.search("课题组|实验室|团队", msg):
            quoted = re.findall(r'[“「"《‘]([^”」"》’]+)[”」"》’]', text)
            candidates = [normalized_name(q) for q in quoted if re.search("课题组|实验室|团队", q)]
            if not candidates:
                candidates = [name for name in self.catalog.lab_ids if name in msg and
                              re.search(r"(?:^|苏大|苏州大学|学院|请问|查询|核实|核验|查查|查|给出|提供|一下|[,。:])" +
                                        re.escape(name) + r"(?=的|需要|有|是|已|对应|lab|[?,。:]|$)", msg)]
            if len(candidates) == 1 and (lab_id := self.catalog.lab_ids.get(candidates[0])):
                return "direct_answer", f"该课题组在苏大目录中的 lab_id 为 {lab_id}。"
            return "refuse", "现有苏大课题组目录中未查到该名称对应的已核验课题组，不能提供已核验 lab_id。"
        honor = HONOR.search(msg)
        if honor and re.search("系|学院", msg) and re.search("教授|老师|导师", msg):
            for row in registry.labs:
                name = normalized_name(row["advisor_name"])
                if not name or not re.search(re.escape(name) + "(?:副?教授|老师|导师)", msg):
                    continue
                units = [normalized_name(row.get(k, "")) for k in ("college", "department")]
                if not any(unit and unit in msg for unit in units):
                    continue
                rest = msg
                for unit in units:
                    if unit:
                        rest = rest.replace(unit, "")
                if (row.get("confidence_status") == "已核实" and not re.search("学院|系", rest)
                        and honor[0] in row["advisor_title"]):
                    return "direct_answer", f"目录所列为{row['college']}{row['advisor_name']}，职称信息为{row['advisor_title']}。"
            return "refuse", "现有公开资料中未查到该院系、教师身份及相关荣誉的核验记录，无法确认。"
        if claims := guarantee_claims(text):
            for row in registry.policies:
                clause = row.get("official_policy_text", "")
                if (row.get("policy_tab") == "postgrad_recommendation" and row.get("confidence_status") == "已核实"
                        and claims <= guarantee_claims(clause)
                        and not re.search("不得|不能|不可|禁止|取消", clause)):
                    return "direct_answer", clause
            return "refuse", "现有苏州大学公开推免政策中未查到该项自动保研或内部通道条款，不能将其视为有效推免依据，请以学校正式推免办法和学院当年公示为准。"

    def check(self, text: str, allowed: TurnEvidenceWhitelist, user_text="", *,
              context_majors=(), weekly_hours_budget=None):
        start = perf_counter()
        issues = []
        approved = []
        original = text
        # Student assertions never authorize facts, including when repeated verbatim.
        text = normalized_text(text)
        verified = allowed.numbers
        sources = "\n".join(normalize("NFKC", s) for s in allowed.entities | allowed.snippets)
        personal_majors = allowed.context_entities | {
            normalize("NFKC", m) for m in context_majors if isinstance(m, str) and m.strip()
        }
        budget = (
            weekly_hours_budget
            if weekly_hours_budget is not None
            else (allowed.weekly_hours_budget if allowed.weekly_hours_budget is not None else (exact_hours(user_text) if user_text else None))
        )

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
            left, right = claim_at(m.string, m.start(), m.end())
            clause = re.sub(r"\[E\d+\]", "", left + m[0] + right).strip()
            vals = numbers(m[0])
            tail_num = re.search(r"(\d+(?:\.\d+)?)$", m[0])
            tail_unit = re.match(r"(学分|万元|元(?:/年)?|[%％]|绩点|GPA|月|年|分(?!钟)|名|人|天)", right, re.I)
            combined = numbers(tail_num[1] + tail_unit[1]) if (tail_num and tail_unit) else set()
            if (vals and (vals <= verified or all(
                v in verified or any(v + s in verified for s in ("/年", "/学年", "/生/年")) for v in vals
            ))) or (combined and combined <= verified):
                return m[0]
            if (duration := DURATION.fullmatch(m[0])) and not HARD_RULE.search(clause):
                n, unit = float(duration[1]), duration[2]
                if unit == "天":
                    if budget and n.is_integer() and 1 <= n <= 7:
                        return m[0]
                else:
                    minutes = n if unit == "分钟" else n * 60
                    if budget and 0 < minutes <= budget * 60:
                        return m[0]
                    if STUDY_ACTION_VERB.match(right) and 0 < minutes <= 90:
                        return m[0]
            if RULE.search(clause):
                if any(clause in source for source in sources.splitlines()):
                    return m[0]
            issue("UNVERIFIED_NUMBER", "minor", "移除无依据的数值")
            return "（具体数值以当年通知为准）"

        def named(m):
            label, sep, name = m.groups()
            if sep in (":", "="):
                before = m.string[max(0, m.start() - 40):m.start()]
                if (
                    any(advisor and before.endswith(advisor) for advisor in allowed.advisors)
                    or any(lab and before.endswith(lab) for lab in allowed.labs)
                    or STATUS_AFTER_COLON.match(name)
                ):
                    return m[0]
            base = ADVISOR_SUFFIX.sub("", name)
            if label in ("课题组", "实验室"):
                if name in allowed.labs or (base and base in allowed.advisors and name.endswith(("课题组", "实验室", "团队"))):
                    return m[0]
                issue("UNGROUNDED_ENTITY", "major", "移除证据外条目")
                return "相关方向"
            for advisor in allowed.advisors:
                if advisor and name.startswith(advisor):
                    tail = name[len(advisor):]
                    role = re.match(r"老师|导师|副教授|教授|副研究员|助理研究员|研究员|讲师", tail)
                    if role and (role[0] in ("老师", "导师") or role[0] in allowed.advisor_titles.get(advisor, ())):
                        return m[0]
            if name in allowed.advisors:
                return m[0]
            issue("INVENTED_ADVISOR", "major", "改用目录证据")
            return "校内教师"

        def advisor_title(m):
            name, role = m[1], m[2]
            advisor = next((w for w in allowed.advisors if w and name.endswith(w)), "")
            if advisor:
                if role in allowed.advisor_titles.get(advisor, ()):
                    return m[0]
                issue("INVENTED_ADVISOR", "major", "移除未经证实的职称")
                return name + "老师"
            return m[0]

        def mentor(m):
            lead, name, role = m[1], m[2], m[3]
            if role == "课题组" and any(name in title for title in allowed.labs):
                return m[0]
            if (name + role) in sources or COMMON.search(name) or any(name.endswith(w) for w in allowed.advisors):
                return m[0]
            issue("INVENTED_ADVISOR", "major", "改用目录证据")
            return lead + "校内教师"

        for major in personal_majors:
            major_in_sources = major in sources
            for hit in re.finditer(re.escape(major), text):
                before, after = claim_at(text, hit.start(), hit.end())
                if MAJOR_ORG_SUFFIX.match(after):
                    continue
                if major_in_sources and not WAIVER_CLAIM.search(after):
                    continue
                if RULE.search(after) and not any((major + after).split("[")[0].strip() in src for src in sources.splitlines()):
                    issue("UNVERIFIED_POLICY", "major", "移除未取证的专业制度")
        claims = guarantee_claims(text)
        if claims and not claims <= set().union(*(guarantee_claims(s) for s in allowed.snippets)):
            issue("UNVERIFIED_POLICY", "major", "改用本轮已核实的政策依据")
            text = ""
        text = CITE.sub(cite, EMAIL.sub(email, text.replace("\ue000", "").replace("\ue001", "")))
        # An invented corporate name won't be found by the catalog trie.
        for company in re.findall(r"[\u3400-\u9fffA-Za-z·]{2,48}有限公司", text):
            if not any(company.endswith(name) for name in re.findall(r"[\u3400-\u9fffA-Za-z·]{2,48}有限公司", sources)):
                issue("UNGROUNDED_ENTITY", "major", "改用已核实的企业名称")
                text = text.replace(company, "相关企业")
        text = NAMED.sub(named, text)
        chunks, end = [], 0
        for i, j, name, kind in self.catalog.matches(text):
            chunks.append(text[end:i])
            end = j
            if kind == "advisor" and name not in allowed.advisors:
                issue("UNGROUNDED_ADVISOR", "major", "移除本轮证据外的导师")
                chunks.append("相关")
            elif (kind == "entity" and name not in allowed.entities and text[i:j] not in sources
                  and not (name in personal_majors and (PERSONAL.search(text[:i]) or MAJOR_ORG_SUFFIX.match(text[j:])))
                  and not (MAJOR_ORG_SUFFIX.match(text[j:]) and (name + "学院") in sources)):
                issue("UNGROUNDED_ENTITY", "minor", "移除未引证条目")
                chunks.append("相关方向")
            else:
                chunks.append(text[i:j])
        text = "".join(chunks) + text[end:]
        text = NUMBER.sub(number, MENTOR.sub(mentor, ADVISOR_TITLE_CHECK.sub(advisor_title, text)))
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
