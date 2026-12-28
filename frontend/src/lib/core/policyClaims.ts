import { normalizedText } from "../privacy";

const admission = "(?:保研|推免|保送)";
const channel = "(?:内部(?:关系|渠道|通道|名额|途径)|托关系|靠关系|走关系|内定|后门|特殊渠道)";
const guarantee = new RegExp([
  "(?:自动|直接|保证|保底|包|必定|一定|无条件|破格免审|百分百|100%)(?:就能|能|可以|获得|获取|拿到|享有|被|成功)*" + admission,
  channel + ".{0,10}" + admission, admission + ".{0,8}" + channel, "内部" + admission + "(?:通道|渠道|名额)",
  "免试直升", "(?:(?:拿|获|得).{0,12}奖|等奖|金奖|银奖|冠军)后?(?:保送|(?:便|就|即|可|能|一定|直接|自动)" +
    "(?:可|以|能|获得|拿到|自动|直接)*" + admission + "(?!加分))",
].join("|"), "g");
const denial = /(?:不代表|不意味着|不等于|未查到|不存在|(?<!有)没有|无法|不会|不能|不得|不可|并非|禁止|不)(?:就|能|可以|有|所谓的)?$/;

// Compare whole assertions so the outcome cannot be detached from its conditions.
export function guaranteeClaims(text: string) {
  const claims = new Set<string>();
  for (const sentence of normalizedText(text).split(/[。!?;\n\x1e]/)) {
    const compact = sentence.replace(/\[E\d+\]|[\s“”「」‘’"'《》]/gi,"").toLowerCase().replace(/,(?=就|即|便|则)/g,"");
    for (const clause of compact.split(",")) {
      if (Array.from(clause.matchAll(guarantee)).some(m => !denial.test(clause.slice(0,m.index)))) {
        claims.add(clause.replace(/^(?:请问|听说|据说|苏大|苏州大学|是不是|是否)+|[吗呢]+$/g,""));
      }
    }
  }
  return Array.from(claims);
}
