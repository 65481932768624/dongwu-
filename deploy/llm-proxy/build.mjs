// Package an explicit allowlist, never the CLI's state, .env or the whole repo.
import { copyFile, mkdir, writeFile } from "node:fs/promises";

const targets = process.argv[2] ? [process.argv[2]] : ["worker", "aliyun-fc", "tencent-scf"];
const here = path => new URL(path, import.meta.url);
for (const target of targets) {
  if (target === "worker") {
    await copyFile(here("agent_proxy_core.mjs"), here("cloudflare-worker.js"));
  } else if (["aliyun-fc", "tencent-scf"].includes(target)) {
    const out = path => here(target + "/.bundle/" + path);
    await mkdir(out(target), { recursive: true });
    for (const file of ["agent_proxy_core.mjs", "node-adapter.mjs", target + "/index.mjs"]) {
      await copyFile(here(file), out(file));
    }
    // Both runtimes support a CommonJS entry at the root of a ZIP.
    await writeFile(out("package.json"), '{"private":true,"type":"commonjs"}\n');
    const entry = target === "aliyun-fc" ? "handler" : "main_handler";
    await writeFile(out("index.js"),
      `exports.${entry} = async (...args) => (await import("./${target}/index.mjs")).${entry}(...args);\n`);
  } else {
    throw new Error("Usage: node build.mjs worker|aliyun-fc|tencent-scf");
  }
}
