"""Automated layered-architecture & dependency-cycle verifier for SooPath Advisor.

Enforces:
1. Zero circular dependencies in backend Python modules and frontend TypeScript/TSX modules.
2. Strict unidirectional layer boundaries across both backend (L0..L5) and frontend (L0..L5).
3. UI components never bypass the API adapter (L3) to reach directly into static snapshot engines (L2).
"""
from __future__ import annotations

import ast
import os
import re
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

BACKEND_LAYERS = {
    "L0_CORE": 0,
    "L1_DATA": 1,
    "L2_ENGINES": 2,
    "L3_LLM": 3,
    "L4_ROUTERS": 4,
    "L5_BOOTSTRAP": 5,
}

FRONTEND_LAYERS = {
    "L0_TYPES": 0,
    "L1_CORE": 1,
    "L2_STATIC": 2,
    "L3_ADAPTER": 3,
    "L4_STATE": 4,
    "L5_UI": 5,
}

BACKEND_CORE_MODULES = {
    "app",
    "app.config",
    "app.schemas",
    "app.career_sources",
    "app.experience_validation",
    "app.catalog_privacy",
}
BACKEND_DATA_MODULES = {"app.data_loader", "app.student_auth"}

FRONTEND_STATIC_MODULES = {"lib/staticAdvisor", "lib/staticDemo", "lib/staticAuth"}
FRONTEND_ADAPTER_MODULES = {"lib/api", "lib/llmClient"}
FRONTEND_STATE_MODULES = {"lib/workspace"}

TS_IMPORT_RE = re.compile(r"""(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?from\s+)?['"]([^'"]+)['"]""")


def classify_backend_module(mod: str) -> str:
    if mod == "app.main":
        return "L5_BOOTSTRAP"
    if mod == "app.routers" or mod.startswith("app.routers."):
        return "L4_ROUTERS"
    if mod == "app.llm" or mod.startswith("app.llm."):
        return "L3_LLM"
    if mod == "app.engines" or mod.startswith("app.engines."):
        return "L2_ENGINES"
    if mod == "app.data" or mod.startswith("app.data.") or mod in BACKEND_DATA_MODULES:
        return "L1_DATA"
    if mod == "app.core" or mod.startswith("app.core.") or mod in BACKEND_CORE_MODULES:
        return "L0_CORE"
    return "L0_CORE"


def classify_frontend_module(mod: str) -> str:
    if mod.startswith("types/"):
        return "L0_TYPES"
    if mod.startswith("app/") or mod.startswith("components/"):
        return "L5_UI"
    if mod.startswith("lib/state/") or mod in FRONTEND_STATE_MODULES:
        return "L4_STATE"
    if mod in FRONTEND_ADAPTER_MODULES or mod.startswith("lib/adapter/"):
        return "L3_ADAPTER"
    if mod.startswith("lib/static/") or mod in FRONTEND_STATIC_MODULES:
        return "L2_STATIC"
    if mod.startswith("lib/"):
        return "L1_CORE"
    return "L5_UI"


def collect_backend_graph(root: Path = ROOT) -> tuple[dict[str, set[str]], dict[str, str]]:
    backend_root = root / "backend"
    py_files = sorted((backend_root / "app").rglob("*.py"))
    edges: dict[str, set[str]] = defaultdict(set)
    modules: dict[str, str] = {}

    for path in py_files:
        rel = path.relative_to(backend_root).as_posix()
        mod = rel[:-3].replace("/", ".")
        is_pkg_init = mod.endswith(".__init__")
        if is_pkg_init:
            mod = mod[:-9]
        modules[mod] = classify_backend_module(mod)
        edges.setdefault(mod, set())
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom):
                if node.level > 0:
                    pkg_parts = mod.split(".")
                    if not is_pkg_init:
                        pkg_parts = pkg_parts[:-1]
                    if node.level > 1:
                        pkg_parts = pkg_parts[: -(node.level - 1)]
                    if node.module:
                        target = ".".join(pkg_parts + node.module.split("."))
                        edges[mod].add(target)
                    else:
                        for alias in node.names:
                            if alias.name != "*":
                                edges[mod].add(".".join(pkg_parts + [alias.name]))
                elif node.module and (node.module.startswith("app.") or node.module.startswith("backend.")):
                    edges[mod].add(node.module.replace("backend.", ""))
            elif isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.name.startswith("app.") or alias.name.startswith("backend."):
                        edges[mod].add(alias.name.replace("backend.", ""))

    # Normalize package-level imports to known modules only.
    known = set(modules)
    normalized: dict[str, set[str]] = {}
    for src, targets in edges.items():
        resolved = set()
        for tgt in targets:
            if tgt in known and tgt != src:
                resolved.add(tgt)
            else:
                parts = tgt.split(".")
                while len(parts) > 1:
                    parts.pop()
                    parent = ".".join(parts)
                    if parent in known:
                        if parent != src:
                            resolved.add(parent)
                        break
        normalized[src] = resolved
    return normalized, modules


def collect_frontend_graph(root: Path = ROOT) -> tuple[dict[str, set[str]], dict[str, str]]:
    src_root = root / "frontend" / "src"
    ts_files = sorted(p for p in src_root.rglob("*") if p.suffix in {".ts", ".tsx"})
    edges: dict[str, set[str]] = defaultdict(set)
    modules: dict[str, str] = {}

    for path in ts_files:
        rel = path.relative_to(src_root).as_posix()
        mod = re.sub(r"\.(ts|tsx)$", "", rel)
        modules[mod] = classify_frontend_module(mod)
        edges.setdefault(mod, set())
        text = path.read_text(encoding="utf-8")
        for match in TS_IMPORT_RE.finditer(text):
            spec = match.group(1)
            if spec.endswith(".json") or spec.endswith(".css"):
                continue
            if spec.startswith("@/"):
                target = re.sub(r"\.(ts|tsx)$", "", spec[2:])
            elif spec.startswith("."):
                target = re.sub(
                    r"\.(ts|tsx)$",
                    "",
                    os.path.normpath(os.path.join(os.path.dirname(rel), spec)).replace("\\", "/"),
                )
            else:
                continue
            if target != mod:
                edges[mod].add(target)

    known = set(modules)
    normalized = {src: {t for t in targets if t in known} for src, targets in edges.items()}
    return normalized, modules


def find_cycles(graph: dict[str, set[str]]) -> list[tuple[str, ...]]:
    visited: set[str] = set()
    on_stack: set[str] = set()
    stack: list[str] = []
    cycles: set[tuple[str, ...]] = set()

    def dfs(node: str) -> None:
        visited.add(node)
        on_stack.add(node)
        stack.append(node)
        for nxt in sorted(graph.get(node, ())):
            if nxt in on_stack:
                idx = stack.index(nxt)
                cyc = tuple(stack[idx:])
                min_idx = min(range(len(cyc)), key=lambda i: cyc[i])
                cycles.add(cyc[min_idx:] + cyc[:min_idx])
            elif nxt not in visited:
                dfs(nxt)
        stack.pop()
        on_stack.remove(node)

    for node in sorted(graph):
        if node not in visited:
            dfs(node)
    return sorted(cycles)


def check_architecture(root: Path = ROOT) -> dict[str, object]:
    py_graph, py_layers = collect_backend_graph(root)
    ts_graph, ts_layers = collect_frontend_graph(root)

    violations: list[str] = []

    py_cycles = find_cycles(py_graph)
    for cyc in py_cycles:
        violations.append(f"[BACKEND CYCLE] {' -> '.join(cyc)} -> {cyc[0]}")

    for src, targets in sorted(py_graph.items()):
        src_layer = py_layers[src]
        src_rank = BACKEND_LAYERS[src_layer]
        for tgt in sorted(targets):
            tgt_layer = py_layers[tgt]
            tgt_rank = BACKEND_LAYERS[tgt_layer]
            if tgt_rank > src_rank:
                violations.append(f"[BACKEND LAYER] {src} ({src_layer}) -> {tgt} ({tgt_layer})")

    ts_cycles = find_cycles(ts_graph)
    for cyc in ts_cycles:
        violations.append(f"[FRONTEND CYCLE] {' -> '.join(cyc)} -> {cyc[0]}")

    for src, targets in sorted(ts_graph.items()):
        src_layer = ts_layers[src]
        src_rank = FRONTEND_LAYERS[src_layer]
        for tgt in sorted(targets):
            tgt_layer = ts_layers[tgt]
            tgt_rank = FRONTEND_LAYERS[tgt_layer]
            if tgt_rank > src_rank:
                violations.append(f"[FRONTEND LAYER] {src} ({src_layer}) -> {tgt} ({tgt_layer})")
            if src_layer in {"L4_STATE", "L5_UI"} and tgt_layer == "L2_STATIC":
                violations.append(
                    f"[FRONTEND BYPASS] {src} ({src_layer}) imports static layer {tgt} directly instead of lib/api"
                )

    return {
        "backend_modules": len(py_graph),
        "backend_edges": sum(len(v) for v in py_graph.values()),
        "backend_cycles": py_cycles,
        "frontend_modules": len(ts_graph),
        "frontend_edges": sum(len(v) for v in ts_graph.values()),
        "frontend_cycles": ts_cycles,
        "violations": violations,
    }


def main() -> int:
    report = check_architecture()
    print(
        f"Backend : {report['backend_modules']} modules, {report['backend_edges']} internal edges, "
        f"{len(report['backend_cycles'])} cycles"
    )
    print(
        f"Frontend: {report['frontend_modules']} modules, {report['frontend_edges']} internal edges, "
        f"{len(report['frontend_cycles'])} cycles"
    )
    violations = report["violations"]
    if violations:
        print(f"[FAIL] {len(violations)} architecture violations found:")
        for item in violations:
            print("  -", item)
        return 1
    print("[PASS] 0 circular dependencies, 0 layer boundary violations.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
