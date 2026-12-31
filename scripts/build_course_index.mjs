// Refresh after exporting plan chunks. The standalone Worker cannot import local data files.
import { readdir, readFile, writeFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const plans = new URL("frontend/public/data-chunks/plans/", root);
const majors = {};
const suffixes = [];
for (const file of (await readdir(plans)).filter(f => f.endsWith(".json")).sort()) {
  const plan = JSON.parse(await readFile(new URL(file, plans), "utf8"));
  const ids = plan.courses.map(c => c.course_id).sort();
  if (!ids.length) continue;
  // Share identical suffix lists across majors, preserving every exact ID (including gaps).
  let prefix = ids[0].slice(0, -1);
  while (!ids.every(id => id.startsWith(prefix))) prefix = prefix.slice(0, -1);
  const list = ids.map(id => id.slice(prefix.length)).join(" ");
  if (!suffixes.includes(list)) suffixes.push(list);
  majors[plan.major_id] = [prefix, suffixes.indexOf(list)];
}
const index = JSON.stringify({ majors, suffixes });
await writeFile(new URL("frontend/src/lib/static/courseIndex.json", root), index + "\n");
const core = new URL("deploy/llm-proxy/agent_proxy_core.mjs", root);
const source = await readFile(core, "utf8");
await writeFile(core, source.replace(/^const COURSE_INDEX = .*;$/m, () => "const COURSE_INDEX = " + index + ";"));
