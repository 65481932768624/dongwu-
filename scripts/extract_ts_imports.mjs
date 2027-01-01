#!/usr/bin/env node
/**
 * Real TypeScript AST dependency extractor for frontend/src.
 *
 * Uses frontend/node_modules/typescript (zero extra dependencies) to extract:
 * - ImportDeclaration (including type-only & side-effect imports)
 * - ExportDeclaration (with moduleSpecifier, including type-only re-exports)
 * - ImportTypeNode (`import("./mod").Type`)
 * - ImportEqualsDeclaration (`import x = require("./mod")`)
 * - Literal dynamic `import("...")`
 * - Literal `require("...")`
 *
 * Resolves `@/` aliases, relative paths, `.ts`/`.tsx` extensions, and
 * `index.ts`/`index.tsx` cleanly, and reports any unresolved internal imports.
 */

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoDefaultRoot = path.resolve(scriptDir, "..");

function parseArgs(argv) {
  let rootDir = repoDefaultRoot;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root" && i + 1 < argv.length) {
      rootDir = path.resolve(argv[i + 1]);
      i += 1;
    } else if (!arg.startsWith("-")) {
      rootDir = path.resolve(arg);
    }
  }
  return { rootDir };
}

function loadTypeScript(rootDir) {
  const req = createRequire(import.meta.url);
  const candidates = [
    path.join(rootDir, "frontend", "node_modules", "typescript"),
    path.join(repoDefaultRoot, "frontend", "node_modules", "typescript"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      try {
        return req(candidate);
      } catch (err) {
        console.error(`[extract_ts_imports] Failed to load TypeScript from ${candidate}: ${err.message}`);
        process.exit(2);
      }
    }
  }
  console.error(
    `[extract_ts_imports] TypeScript compiler not found. Checked: ${candidates.join(", ")}. ` +
      "Install frontend dependencies before running architecture verification.",
  );
  process.exit(2);
}

function collectTsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectTsFiles(full, out);
    } else if (entry.isFile() && (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx"))) {
      out.push(full);
    }
  }
  return out;
}

function extractSpecifiers(ts, sourceFile) {
  const specs = [];

  function record(node, text) {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    specs.push({ specifier: text, line: line + 1 });
  }

  function visit(node) {
    if (ts.isImportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      record(node.moduleSpecifier, node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      record(node.moduleSpecifier, node.moduleSpecifier.text);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteralLike(node.argument.literal)
    ) {
      record(node.argument.literal, node.argument.literal.text);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      node.moduleReference.expression &&
      ts.isStringLiteralLike(node.moduleReference.expression)
    ) {
      record(node.moduleReference.expression, node.moduleReference.expression.text);
    } else if (ts.isCallExpression(node) && node.arguments.length >= 1) {
      const firstArg = node.arguments[0];
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require";
      if ((isDynamicImport || isRequire) && ts.isStringLiteralLike(firstArg)) {
        record(firstArg, firstArg.text);
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return specs;
}

function resolveInternal(cleanSpec, fromFilePath, srcRoot, knownFiles) {
  const rawTarget = cleanSpec.startsWith("@/")
    ? path.resolve(srcRoot, cleanSpec.slice(2))
    : path.resolve(path.dirname(fromFilePath), cleanSpec);
  const relFromSrc = path.relative(srcRoot, rawTarget).split(path.sep).join("/");
  if (relFromSrc.startsWith("../") || relFromSrc === ".." || path.isAbsolute(relFromSrc)) {
    return null;
  }

  const candidates = [];
  if (/\.(ts|tsx)$/.test(relFromSrc)) {
    candidates.push(relFromSrc);
  } else if (/\.(js|jsx)$/.test(relFromSrc)) {
    const stem = relFromSrc.replace(/\.(js|jsx)$/, "");
    candidates.push(`${stem}.ts`, `${stem}.tsx`);
  } else if (relFromSrc) {
    candidates.push(
      `${relFromSrc}.ts`,
      `${relFromSrc}.tsx`,
      `${relFromSrc}/index.ts`,
      `${relFromSrc}/index.tsx`,
    );
  } else {
    candidates.push("index.ts", "index.tsx");
  }

  for (const cand of candidates) {
    if (knownFiles.has(cand)) return knownFiles.get(cand);
  }
  return null;
}

function main() {
  const { rootDir } = parseArgs(process.argv.slice(2));
  const srcRoot = path.join(rootDir, "frontend", "src");
  if (!fs.existsSync(srcRoot)) {
    console.error(`[extract_ts_imports] Frontend source directory not found: ${srcRoot}`);
    process.exit(2);
  }

  const ts = loadTypeScript(rootDir);
  const files = collectTsFiles(srcRoot);

  const fileEntries = files
    .map((filePath) => {
      const relPosix = path.relative(srcRoot, filePath).split(path.sep).join("/");
      const mod = relPosix.replace(/\.(ts|tsx)$/, "");
      return { filePath, relPosix, mod };
    })
    .sort((a, b) => (a.relPosix < b.relPosix ? -1 : a.relPosix > b.relPosix ? 1 : 0));

  const knownFiles = new Map(fileEntries.map((entry) => [entry.relPosix, entry.mod]));
  const modules = [];
  const edges = {};
  const lines = {};
  const unresolved = [];

  for (const { filePath, relPosix, mod } of fileEntries) {
    modules.push(mod);
    const text = fs.readFileSync(filePath, "utf8");
    lines[mod] = text.length === 0 ? 0 : text.replace(/\r?\n$/, "").split(/\r\n|\r|\n/).length;
    const scriptKind = relPosix.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const sourceFile = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true, scriptKind);
    const targets = new Set();

    for (const { specifier, line } of extractSpecifiers(ts, sourceFile)) {
      const cleanSpec = specifier.split(/[?#]/, 1)[0];
      if (!cleanSpec.startsWith("@/") && !cleanSpec.startsWith(".")) continue;
      if (cleanSpec.endsWith(".json") || cleanSpec.endsWith(".css")) continue;
      const resolved = resolveInternal(cleanSpec, filePath, srcRoot, knownFiles);
      if (resolved === null) {
        unresolved.push({ source: mod, specifier, line });
      } else if (resolved !== mod) {
        targets.add(resolved);
      }
    }

    edges[mod] = Array.from(targets).sort();
  }

  process.stdout.write(JSON.stringify({ modules, edges, lines, unresolved }));
}

main();
