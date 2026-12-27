"""Pure string normalization, major matching, and canonical skill tokenization primitives."""
import re
from functools import lru_cache
from unicodedata import normalize

from ..data.provenance import LAB_SKILL_FIELDS
from ..schemas import LabItem, OutletItem

GRADE_LABELS = ("大一", "大二", "大三", "大四", "大五")
GOAL_LABELS = {
    "direct_employment": "就业", "postgrad_exam": "考研", "postgrad_recommend": "保研",
    "civil_service": "考公与选调", "research_lab": "科研进组", "major_transfer": "转专业",
    "scholarship": "奖学金与综测", "entrepreneurship": "创新创业", "study_abroad": "海外留学",
}
POLICY_SECTIONS = {
    "postgrad_recommendation": "保研", "postgrad_entrance_exam": "考研",
    "civil_service_and_xuandiao": "考公与选调", "student_work_and_volunteer_strategy": "学生工作与志愿服务",
    "dachuang_program": "大学生创新创业训练计划", "innovation_credits": "双创学分",
    "incubation_and_spaces": "创业孵化", "micro_major": "双创微专业",
}
GOAL_POLICY_TERMS = {
    "postgrad_recommend": ("保研", "推免"), "postgrad_exam": ("考研",),
    "civil_service": ("考公", "选调"), "scholarship": ("奖学金", "奖评", "志愿"),
    "entrepreneurship": ("创新创业", "双创", "大创", "孵化"), "major_transfer": ("转专业",),
    "study_abroad": ("留学", "交换", "境外升学", "CSC"),
}

DIRECTION_ALIASES = {
    "cpp_systems_perf": ("c++", "cpp", "c语言", "linux系统", "高性能"),
    "python_eng_fullstack": ("python", "fastapi", "自动化脚本", "爬虫"),
    "java_enterprise_backend": ("java", "spring", "jvm", "企业级后端"),
    "go_cloud_native": ("go", "golang", "云原生", "kubernetes", "grpc", "后端"),
    "rust_systems_infra": ("rust", "wasm", "webassembly", "内存安全"),
    "frontend_ts_fullstack": ("前端", "typescript", "ts", "react", "vue", "node.js", "全栈"),
    "mobile_app_dev": ("移动端", "app开发", "android", "ios", "flutter", "swift", "kotlin", "跨端", "鸿蒙"),
    "cybersecurity_pentest": ("网安", "网络安全", "信息安全", "渗透", "ctf", "密码学"),
    "software_qa_sdet": ("软件测试", "测开", "qa", "sdet", "自动化测试", "playwright"),
    "deep_learning_multimodal": ("ai", "人工智能", "深度学习", "机器学习", "多模态", "计算机视觉", "pytorch", "cv", "神经网络"),
    "llm_ai_agent_dev": ("大模型", "llm", "ai agent", "agent", "智能体", "多智能体", "rag", "langgraph", "langchain", "dify", "coze", "自然语言处理", "nlp", "提示词工程"),
    "data_science_ba": ("数据科学", "数据分析", "数据挖掘", "数据可视化", "商业分析", "sql", "大数据"),
    "unity_game_dev": ("unity", "游戏", "游戏开发", "c#", "游戏策划"),
    "unreal_engine_3d": ("unreal", "ue5", "ue4", "虚幻引擎", "3a游戏", "实时三维", "数字孪生"),
    "computer_graphics_rendering": ("图形学", "opengl", "shader", "vulkan", "渲染", "glsl", "光线追踪"),
    "mcu_embedded_hardware": ("单片机", "stm32", "esp32", "嵌入式", "freertos", "pcb", "物联网", "硬件"),
    "fpga_ic_design": ("fpga", "verilog", "数字ic", "集成电路", "芯片", "risc-v", "微电子"),
    "robotics_embodied_ai": ("ros", "ros2", "机器人", "具身智能", "slam", "无人机"),
    "math_modeling_or": ("数学建模", "运筹", "美赛", "mcm", "matlab", "优化模型"),
    "physics_math_research": ("理论物理", "物理", "数学科研", "量子", "凝聚态", "光电"),
    "materials_chem_energy": ("纳米", "材料", "材化", "化学", "新能源", "储能", "电池", "催化"),
    "biomed_lifesci_research": ("生医", "生物医药", "生物医学", "生物", "药学", "医药", "生命科学", "生信"),
    "quant_finance_fe": ("量化", "金融工程", "量化投研", "量化金融", "回测"),
    "ib_equity_research": ("投行", "行研", "投资银行", "商业金融", "财务分析", "估值", "金融"),
    "law_practice_compliance": ("法学", "法条", "律所", "律师", "合规", "知识产权", "模拟法庭", "法律实务"),
    "civil_service_jiangsu_xuandiao": ("考公", "选调", "公务员", "行测", "申论", "公文写作"),
    "new_media_brand_storytelling": ("新媒体", "传媒", "数字叙事", "短视频", "视频剪辑", "运营", "广告", "新闻"),
    "pm_ui_ux_design": ("产品", "产品经理", "用户研究", "ux", "ui", "figma", "交互设计"),
    "overseas_grad_study": ("留学", "出国深造", "海外读研", "雅思", "托福", "套磁"),
    "innovation_entrepreneurship_dachuang": ("大创", "双创", "创新创业", "创业", "项目孵化", "路演"),
}

# Very broad catalog terms are supporting signals, such as “软件” in a competition title.
BROAD_TERMS = {
    "人工智能", "软件", "网络", "数据", "视觉", "电子", "控制", "设计", "工程", "创新", "应用", "交叉",
    "科研", "前沿", "挑战杯", "国创赛", "互联网+", "统计", "技术", "python", "c++", "linux", "git",
}

LAB_SKILL_ALIASES = {
    "c/c++": ("c++", "c语言", "c/c++"),
    "unity": ("unity", "虚拟现实", "实时交互"),
    "图形学": ("图形学", "opengl", "渲染"),
    "法条": ("法条", "法律", "法学"),
    "生物医药": ("生物医药", "生物", "药学", "医学"),
}

COMPETITION_ALIASES = {
    "comp_ccf_csp": ("CSP", "CCFCSP"),
    "comp_ccf_ccsp": ("CCSP", "CCFCCSP"),
    "comp_mcm_icm": ("美赛", "MCM", "ICM"),
    "comp_tianjiabing": ("田家炳",),
}

GENERIC_SKILL_STOP = {
    "基础", "入门", "工具", "技能", "核心", "实验", "项目", "能力", "研究",
    "案例分析", "理论素养", "人文素养", "政治素养", "职业伦理", "伦理", "法规",
    "沟通", "协作", "方法", "思维", "应用", "原理", "概论", "导论", "编程", "模拟",
    "分析", "管理", "系统", "设计", "理论", "素养", "写作", "开发", "处理", "运营",
    "测试", "评估", "规范", "安全", "工作", "常识", "实务", "实战", "精通", "扎实",
    "掌握", "了解", "熟悉", "技术", "工程", "数据", "模型", "控制", "视觉", "网络", "软件", "硬件",
    "数据处理", "编程基础", "研究方法", "基础知识",
    "go", "ps", "id", "ae", "md", "and", "or", "with",
}

SKILL_ALIASES = {
    "typescript": ("ts",), "javascript": ("js", "ecmascript", "es6"), "python": ("py", "python3"),
    "html": ("html5",), "css": ("css3",),
    "c_lang": ("c语言", "c/c++"), "cpp": ("c++", "c/c++", "c++11", "c++14", "c++17", "c++20"), "csharp": ("c#",),
    "r_lang": ("r语言",), "golang": ("go语言",),
    "ai": ("人工智能", "artificial intelligence"), "机器学习": ("ml", "machine learning"),
    "深度学习": ("dl", "deep learning"), "llm": ("大语言模型", "大模型", "large language model"),
    "agent": ("ai agent", "智能体", "ai智能体", "多智能体", "multi-agent", "langchain", "langgraph", "rag", "agentic"),
    "多模态": ("multimodal", "vlm", "图文多模态", "视觉语言模型"),
    "强化学习": ("rl", "reinforcement learning", "drl"),
    "知识图谱": ("kg", "knowledge graph"),
    "具身智能": ("embodied ai", "vla", "人形机器人"),
    "微调": ("lora", "qlora", "sft", "rlhf", "模型微调"),
    "nlp": ("自然语言处理", "natural language processing"),
    "cv": ("计算机视觉", "机器视觉", "computer vision"),
    "sql": ("mysql", "postgresql", "postgres", "sqlite", "结构化查询语言"),
    "react": ("react.js", "reactjs"), "vue": ("vue.js", "vuejs", "vue2", "vue3"),
    "node.js": ("nodejs",), "spring boot": ("springboot",), "docker": ("dockerfile",),
    "kubernetes": ("k8s",), "单片机": ("mcu", "stm32", "esp32"), "嵌入式": ("embedded systems",),
    "fpga": ("现场可编程门阵列",), "verilog": ("systemverilog",), "pcb": ("电路板", "印制电路板"),
    "ros": ("ros2", "ros 2"), "plc": ("可编程逻辑控制器", "工业控制"),
    "matlab": ("mat lab",), "simulink": ("simu link",), "cad": ("计算机辅助设计", "autocad", "solidworks"),
    "unity": ("unity3d",), "图形学": ("计算机图形学", "computer graphics"),
    "figma": (), "ui设计": ("ui 设计", "用户界面设计", "ui"), "交互设计": ("interaction design", "ux design", "ux"),
    "photoshop": ("adobe photoshop",), "illustrator": ("adobe illustrator",),
    "premiere": ("adobe premiere pro", "adobe premiere", "premiere pro"),
    "after effects": ("adobe after effects", "ae动效", "ae 动效"),
    "indesign": ("adobe indesign",), "blender": (), "c4d": ("cinema 4d", "cinema4d"),
    "字体排版": ("网格排版", "版式设计"), "spss": ("ibm spss",), "stata": (),
    "计量经济学": ("econometrics",), "cpa": ("注册会计师",), "财务分析": ("financial analysis",),
    "法考": ("法律职业资格考试", "法律职业资格证"),
    "法律检索": ("法条检索", "juristic research", "legal research"),
    "catti": ("翻译专业资格",), "trados": ("sdl trados",),
    "笔译": ("笔口译", "口笔译", "书面翻译"), "口译": ("笔口译", "口笔译", "同声传译", "交替传译"),
    "本地化": ("l10n", "localization"), "临床": ("临床医学", "clinical medicine"),
    "医学影像": ("radiology", "medical imaging"), "护理": ("nursing",),
    "教学设计": ("instructional design",), "教师资格证": ("教资",), "行测": ("行政职业能力测验",),
    "申论": (), "公文写作": ("公文撰写",), "公共管理": ("public administration",),
    "公共政策": ("政策研究", "政策分析", "public policy"),
    "public_relations": ("公关", "公共关系", "public relations"), "pull_request": ("pull request",),
    "生物信息学": ("bioinformatics",), "概率统计": ("概率论与数理统计", "概率与统计"),
}

ASCII_SKILL = re.compile(r"(?<![a-z0-9_+#])[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\+\+|#)?")
CJK_SKILL = re.compile(r"[\u3400-\u9fff]{2,}")
ADOBE_CONTEXT = re.compile(r"illustrator|photoshop|indesign|版式|插画|(?<!计算机)(?<!机器)视觉|平面")
PREMIERE_CONTEXT = re.compile(r"premiere|after effects|剪辑|视频制作|动效|(?<![a-z0-9])ae(?![a-z0-9])")
PR_CONTEXT = (
    (re.compile(r"公关|公共关系|public relations|媒体关系|舆情"), "public_relations"),
    (re.compile(r"pull request|代码审查|开源|(?<![a-z0-9])github(?![a-z0-9])"), "pull_request"),
    (PREMIERE_CONTEXT, "premiere"),
)
EXPLICIT_LANGUAGE_TOKENS = {"c_lang", "csharp", "r_lang"}
ALIAS_TOKENS: dict[str, set[str]] = {}
for _canonical, _aliases in SKILL_ALIASES.items():
    for _alias in _aliases if _canonical in EXPLICIT_LANGUAGE_TOKENS else (_canonical, *_aliases):
        ALIAS_TOKENS.setdefault(_alias, set()).add(_canonical)
ALIAS_PATTERNS = {
    "法考": r"(?<!算)法考",
    "行测": r"(?<!并)行测(?!试)",
}
SKILL_PHRASES = re.compile("|".join(
    ALIAS_PATTERNS.get(
        alias,
        (r"(?<![a-z0-9_+#])" if alias[0].isascii() else "")
        + re.escape(alias)
        + (r"(?![a-z0-9_+#])" if alias[-1].isascii() else ""),
    )
    for alias in sorted(ALIAS_TOKENS, key=lambda term: (-len(term), term))
))


def key(text: str) -> str:
    return normalize("NFKC", text).strip().casefold()


def contains(query: str, *values: str) -> bool:
    query = key(query)
    return not query or any(query in key(value) for value in values)


def term_in(term: str, text: str) -> bool:
    return bool(term and (ascii_term(term).search(text) if term.isascii() else term in text))


@lru_cache(maxsize=4096)
def ascii_term(term: str):
    return re.compile(r"(?<![a-z0-9+#])" + re.escape(term) + r"(?![a-z0-9+#])")


def major_key(value: str) -> str:
    return re.sub(r"(?:\([^()]*\)\s*)+$", "", key(value)).strip()


def major_fit(related: list[str], major_id: str, major_name: str) -> int:
    identity = {major_key(major_id), major_key(major_name)} - {""}
    names = [major_key(value) for value in related]
    if names and names[0] in identity:
        return 3
    if identity.intersection(names):
        return 2
    if any(re.match(r"^(?:全学科|全专业|不限)", name) for name in names):
        return 1
    return 0


def major_match(related: list[str], major_id: str, major_name: str) -> bool:
    return not major_id or major_fit(related, major_id, major_name) > 0


@lru_cache(maxsize=8192)
def skill_tokens(value: str) -> frozenset[str]:
    text = key(value)
    tokens = set()

    def canonicalize(match: re.Match[str]) -> str:
        tokens.update(ALIAS_TOKENS[match[0]])
        return " " * len(match[0])

    remaining = SKILL_PHRASES.sub(canonicalize, text)
    tokens.update(
        token for token in ASCII_SKILL.findall(remaining)
        if len(token) > 1 and token not in EXPLICIT_LANGUAGE_TOKENS and token != "pr"
        and any(char.isalpha() for char in token)
    )
    tokens.update(match[0] for match in CJK_SKILL.finditer(text) if " " not in remaining[match.start():match.end()])
    if ascii_term("go").search(text) and (text == "go" or re.search(
            r"后端|云原生|语言|编程|开发|技术栈|grpc|gin|java|python|golang|\bgo\s*/|/\s*go\b", text)):
        tokens.add("golang")
    if ADOBE_CONTEXT.search(text):
        if ascii_term("ai").search(text) or "平面设计" in text:
            tokens.add("illustrator")
        if not re.search(r"人工智能|artificial intelligence", text):
            tokens.discard("ai")
    if ascii_term("pr").search(text):
        meanings = {meaning for cue, meaning in PR_CONTEXT if cue.search(text)}
        if len(meanings) == 1:
            tokens.update(meanings)
    return frozenset(tokens - GENERIC_SKILL_STOP)


def skill_matches(skill: str, current: list[str]) -> bool:
    required = skill_tokens(skill)
    return any(required & skill_tokens(value) for value in current)


def all_lab_skills(lab: LabItem) -> list[str]:
    return list(dict.fromkeys(skill for field in LAB_SKILL_FIELDS for skill in getattr(lab.required_skills, field)))


def lab_search_fields(lab: LabItem):
    return (
        lab.lab_id, lab.lab_name, lab.advisor_name, lab.college, lab.department, lab.advisor_title,
        *lab.research_directions, *lab.related_majors, *lab.achievements, *all_lab_skills(lab),
    )


def exclusion_penalty(keywords, *values) -> int:
    text = key(" ".join(values))
    return min(45, 15 * sum(term_in(key(word), text) for word in keywords))


def is_general_course(module: str) -> bool:
    return bool(re.search(r"通识|新生研讨|general", module or "", re.I))


def outlet_required_skills(outlet: OutletItem) -> list[str]:
    required = [skill for skill in outlet.must_have_skills if skill.strip()]
    unique = {}
    for skill in required or outlet.hard_skills_matrix.get("must_have", []):
        if label := key(skill):
            unique.setdefault(skill_tokens(skill) or label, skill.strip())
    return list(unique.values())


def outlet_skills(outlet: OutletItem) -> list[str]:
    return [
        *outlet_required_skills(outlet), *outlet.bonus_skills,
        *(skill for group, skills in outlet.hard_skills_matrix.items() if group != "must_have" for skill in skills),
    ]


def fresh_grad_search_fields(outlet: OutletItem) -> tuple[str, ...]:
    requirements = outlet.fresh_grad_requirements
    if requirements is None:
        return ()
    return (
        requirements.target_grad_profile, requirements.campus_exam_format,
        *requirements.must_pass_core, *requirements.resume_plus_points, *requirements.not_required_for_fresh_grad,
        *requirements.recruitment_sources,
    )
