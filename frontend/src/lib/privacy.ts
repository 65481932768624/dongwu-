export function safeText(value: string) {
  const restricted =
    /薪[\s资酬水金俸级]{0,3}(?:资|酬|水|金|俸|级)|(?:月|年|日|周|时|起|底|实习|税前|税后|基本|总)薪|工\s*资|总包|年包|年终奖|劳务报酬|劳动报酬|(?:月|年|日)(?:收入|入账|入(?=\s*[¥$￥\d零一二两三四五六七八九十百千万]))|每小时\s*[¥$￥\d零一二两三四五六七八九十百千万]+\s*(?:元|块|k|w)?|\d+\s*薪|\b(?:salar(?:y|ies)|wages?|payroll|compensation|remuneration|stipends?|earnings|base\s*pay|take[- ]home pay|pay\s*(?:grade|band|range|rate|scale|package)|paid\s+per)\b|(?:到手|税前|税后)(?=\s*[¥$￥\d零一二两三四五六七八九十百千万])|\d+(?:\.\d+)?\s*(?:k|w|千|万|元|人民币)\s*(?:[/／每]月|[/／每]年|[/／每]小时|monthly|annually)/i;
  const amount =
    /[¥$]\s*\d[\d,.]*|\d[\d,.]*\s*(?:[kw](?![a-z])|[千万元块]|人民币|rmb\b|usd\b)|[零一二两三四五六七八九十百千万]+\s*[元块万]/gi;
  const context = /按月|每月|实习|转正|试用期|待遇/;
  const bareAmount =
    "\\d[\\d,.]{2,}(?![\\d,.])(?!\\s*(?:学分|学时|小时|分钟|个?月|年|周|天|人|项|次|门|名|份|字))";
  const barePay = new RegExp(
    `(?:${context.source})(?:期间|工资|待遇|发放|给到?|开到|大约|约|可达|是|为|[:=\\s])*${bareAmount}`
  );
  const leadingAmount = new RegExp(`^(?:${amount.source}|${bareAmount})`, "i");
  let previousPay = false;
  return value.replace(/(?:\d[,，]\d|[^,，。！？!?；;\r\n])+/g, (part) => {
    const text = part.normalize("NFKC");
    if (/(?:奖学金|助学金)/.test(text) && !/薪|工资|实习|转正|试用期|岗位|年包|总包|每小时/.test(text)) {
      previousPay = false;
      return part;
    }
    const hasContext = context.test(text);
    const hasKeyword = restricted.test(text);
    const amounts = Array.from(text.matchAll(amount));
    const hasAmount = amounts.some(
      (match) =>
        !/(?:奖学金|助学金)(?:标准|金额|额度|为|是|[:：\s])*$/.test(text.slice(0, match.index))
    );
    const hasBarePay = barePay.test(text);
    const detached = previousPay && leadingAmount.test(text.trimStart());
    previousPay = (hasContext || hasKeyword) && !(hasAmount || hasBarePay);
    return hasKeyword || (hasContext && hasAmount) || hasBarePay || detached ? "[相关内容已隐藏]" : part;
  });
}

export function safeStudentText(value: string) {
  const normalized = value.normalize("NFKC");
  const separator = "[ \\t().\\-‐‑–\\u200b\\u200c\\u200d]*";
  const phone = new RegExp(
    `(?<![A-Za-z0-9])(?:(?:\\+86|0086)${separator})?1${separator}[3-9](?:${separator}[0-9]){9}(?![A-Za-z0-9])`,
    "g"
  );
  const cleaned = normalized
    .replace(
      /[A-Za-z0-9_+%-]+(?:\.[A-Za-z0-9_+%-]+)*@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,63}(?![A-Za-z0-9-])/g,
      "[已脱敏邮箱]"
    )
    .replace(/(学号(?:是|为)?\s*[:=]?\s*)[0-9](?:[ \t\-‐‑–]*[0-9]){9,11}(?![0-9])/g, "$1[已脱敏学号]")
    .replace(phone, "[已脱敏手机号]")
    .replace(/(?<![A-Za-z0-9])[0-9]{10,12}(?![A-Za-z0-9])/g, "[已脱敏学号]")
    .replace(
      /((?:我叫|姓名(?:是|为|(?=\s*[:=])|(?=[\u3400-\u9fff])))[ \t]*[:=]?[ \t]*[「『“"']?)(?:(?!(?:和|及|与|填写|一栏|字段|信息|加密|脱敏))[\u3400-\u9fff](?:(?!(?:同学|老师|来自|今年|目前|现在|想|请|可以|希望|正在|是|在|的|学号|手机|邮箱|邮件))[\u3400-\u9fff·]){1,7}|[A-Za-z][A-Za-z'-]*(?:[ \t]+[A-Z][A-Za-z'-]*)*)/g,
      "$1[已脱敏姓名]"
    )
    .replace(
      /(我是[ \t]*[「『“"']?)((?!(?:大一|大二|大三|大四|新生|学生|本科|硕士|博士|研一|研二|零基础|小白|新手|文科|理科|工科|商科|法学|金融|数学|中文|计科|人工|智能|苏大|转专业|在读|普通|应届|跨考|迷茫|准备|想要|打算|外院|传媒|物理|化学|材料|医学|药学|艺术|建筑))[\u3400-\u9fff]{2,3})(?=[，,。！？!?\s」』”"']|$)/g,
      "$1[已脱敏姓名]"
    );
  return safeText(cleaned === normalized ? value : cleaned);
}
