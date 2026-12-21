"""Official recruiting portals checked on 2026-12-21."""

PORTAL_VERIFIED_AT = "2026-12-21"
NATIONAL_PORTAL = ("国家大学生就业服务平台", "https://www.ncss.cn/")
PORTALS = {
    "华为": ("华为招聘", "https://career.huawei.com/"),
    "腾讯": ("腾讯校园招聘", "https://join.qq.com/"),
    "字节跳动": ("字节跳动招聘", "https://jobs.bytedance.com/"),
    "阿里": ("阿里巴巴集团招聘", "https://talent.alibaba.com/"),
    "大疆": ("大疆招聘", "https://we.dji.com/"),
    "比亚迪": ("比亚迪招聘", "https://job.byd.com/"),
    "宁德时代": ("宁德时代校园招聘", "https://talent.catl.com/campus-recruitment/catlhr/143035"),
    "迈瑞": ("迈瑞医疗招聘", "https://career.mindray.com/"),
    "国家大学生就业服务平台": NATIONAL_PORTAL,
    "苏州大学": ("苏州大学招生就业处", "https://zjc.suda.edu.cn/"),
    "江苏": ("江苏省人力资源和社会保障厅", "https://jshrss.jiangsu.gov.cn/"),
}


def recruitment_source_links(labels: list[str]) -> list[dict[str, str]]:
    """Offer only named official portals, including a public search portal for generic channels."""
    matched = {portal: None for label in labels for keyword, portal in PORTALS.items() if keyword in label}
    if labels and (not matched or any(not any(keyword in label for keyword in PORTALS) for label in labels)):
        matched[NATIONAL_PORTAL] = None
    return [{"name": name, "url": url} for name, url in matched]
