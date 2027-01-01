"""Automated layered-architecture & dependency-cycle verifier for SooPath Advisor.

Enforces:
1. Zero circular dependencies in backend Python modules (Python AST) and frontend
   TypeScript/TSX modules (real TypeScript compiler AST via scripts/extract_ts_imports.mjs).
2. Strict unidirectional layer boundaries across both backend (L0..L5) and frontend (L0..L5).
3. UI/State layers never bypass the API adapter (L3) to reach directly into static snapshot
   engines (L2), including dynamic import() and type-only imports.
4. Zero unresolved internal TypeScript imports (`@/...` or relative paths).
"""
from __future__ import annotations

import ast
import json
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TS_EXTRACTOR_SCRIPT = Path(__file__).resolve().parent / "extract_ts_imports.mjs"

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


def _collect_backend_graph_full(
    root: Path = ROOT,
) -> tuple[dict[str, set[str]], dict[str, str], dict[str, int]]:
    backend_root = root / "backend"
    py_files = sorted((backend_root / "app").rglob("*.py"))
    edges: dict[str, set[str]] = defaultdict(set)
    modules: dict[str, str] = {}
    line_counts: dict[str, int] = {}

    for path in py_files:
        rel = path.relative_to(backend_root).as_posix()
        mod = rel[:-3].replace("/", ".")
        is_pkg_init = mod.endswith(".__init__")
        if is_pkg_init:
            mod = mod[:-9]
        modules[mod] = classify_backend_module(mod)
        edges.setdefault(mod, set())
        source = path.read_text(encoding="utf-8")
        line_counts[mod] = len(source.splitlines())
        tree = ast.parse(source)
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
    return normalized, modules, line_counts


def collect_backend_graph(root: Path = ROOT) -> tuple[dict[str, set[str]], dict[str, str]]:
    normalized, modules, _ = _collect_backend_graph_full(root)
    return normalized, modules


def _collect_frontend_graph_full(
    root: Path = ROOT,
) -> tuple[dict[str, set[str]], dict[str, str], dict[str, int], list[dict[str, object]]]:
    if not TS_EXTRACTOR_SCRIPT.exists():
        raise RuntimeError(f"TypeScript AST extractor script not found: {TS_EXTRACTOR_SCRIPT}")
    try:
        proc = subprocess.run(
            ["node", str(TS_EXTRACTOR_SCRIPT), "--root", str(root)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=False,
        )
    except FileNotFoundError as exc:
        raise RuntimeError(
            "Node.js (`node`) is required for real TypeScript AST dependency verification; "
            "refusing to silently fall back to incomplete regex parsing."
        ) from exc

    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout or "").strip()
        raise RuntimeError(f"TypeScript AST extraction failed (exit {proc.returncode}): {detail}")

    try:
        payload = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"TypeScript AST extractor returned invalid JSON: {exc}") from exc

    raw_modules: list[str] = payload.get("modules", [])
    raw_edges: dict[str, list[str]] = payload.get("edges", {})
    raw_lines: dict[str, int] = payload.get("lines", {})
    unresolved: list[dict[str, object]] = payload.get("unresolved", [])

    modules = {mod: classify_frontend_module(mod) for mod in raw_modules}
    known = set(modules)
    normalized = {
        mod: {tgt for tgt in raw_edges.get(mod, []) if tgt in known and tgt != mod}
        for mod in raw_modules
    }
    line_counts = {mod: int(raw_lines.get(mod, 0)) for mod in raw_modules}
    return normalized, modules, line_counts, unresolved


def collect_frontend_graph(root: Path = ROOT) -> tuple[dict[str, set[str]], dict[str, str]]:
    normalized, modules, _, _ = _collect_frontend_graph_full(root)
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


def _max_fanout_by_layer(
    graph: dict[str, set[str]],
    layers: dict[str, str],
    layer_order: dict[str, int],
) -> dict[str, int]:
    result = {layer: 0 for layer in layer_order}
    for mod, targets in graph.items():
        layer = layers[mod]
        result[layer] = max(result.get(layer, 0), len(targets))
    return result


def _top_hotspots(
    graph: dict[str, set[str]],
    layers: dict[str, str],
    line_counts: dict[str, int],
    limit: int = 10,
) -> list[dict[str, object]]:
    ranked = sorted(
        graph.items(),
        key=lambda item: (-len(item[1]), -line_counts.get(item[0], 0), item[0]),
    )
    return [
        {
            "module": mod,
            "layer": layers[mod],
            "fanout": len(targets),
            "lines": line_counts.get(mod, 0),
        }
        for mod, targets in ranked[:limit]
    ]


def check_architecture(root: Path = ROOT) -> dict[str, object]:
    py_graph, py_layers, py_lines = _collect_backend_graph_full(root)
    ts_graph, ts_layers, ts_lines, unresolved = _collect_frontend_graph_full(root)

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

    for item in unresolved:
        violations.append(
            f"[FRONTEND UNRESOLVED] {item['source']}:{item['line']} -> {item['specifier']}"
        )

    return {
        "backend_modules": len(py_graph),
        "backend_edges": sum(len(v) for v in py_graph.values()),
        "backend_cycles": py_cycles,
        "frontend_modules": len(ts_graph),
        "frontend_edges": sum(len(v) for v in ts_graph.values()),
        "frontend_cycles": ts_cycles,
        "violations": violations,
        "backend_max_fanout_by_layer": _max_fanout_by_layer(py_graph, py_layers, BACKEND_LAYERS),
        "frontend_max_fanout_by_layer": _max_fanout_by_layer(ts_graph, ts_layers, FRONTEND_LAYERS),
        "backend_hotspots": _top_hotspots(py_graph, py_layers, py_lines, limit=10),
        "frontend_hotspots": _top_hotspots(ts_graph, ts_layers, ts_lines, limit=10),
        "unresolved_internal_imports": unresolved,
    }


def _fmt_layer_fanout(layer_map: dict[str, int]) -> str:
    return ", ".join(f"{layer}={count}" for layer, count in layer_map.items())


def main() -> int:
    report = check_architecture()
    print(
        f"Backend  (Python AST): {report['backend_modules']} modules, {report['backend_edges']} internal edges, "
        f"{len(report['backend_cycles'])} cycles"
    )
    print(f"  Max fan-out/layer  : {_fmt_layer_fanout(report['backend_max_fanout_by_layer'])}")
    print(
        f"Frontend (TS AST)    : {report['frontend_modules']} modules, {report['frontend_edges']} internal edges, "
        f"{len(report['frontend_cycles'])} cycles, {len(report['unresolved_internal_imports'])} unresolved"
    )
    print(f"  Max fan-out/layer  : {_fmt_layer_fanout(report['frontend_max_fanout_by_layer'])}")

    print("Top Backend Hotspots :")
    for item in report["backend_hotspots"][:5]:
        print(f"  - {item['module']} ({item['layer']}): fanout={item['fanout']}, lines={item['lines']}")

    print("Top Frontend Hotspots:")
    for item in report["frontend_hotspots"][:5]:
        print(f"  - {item['module']} ({item['layer']}): fanout={item['fanout']}, lines={item['lines']}")

    violations = report["violations"]
    if violations:
        print(f"[FAIL] {len(violations)} architecture violations found:")
        for item in violations:
            print("  -", item)
        return 1
    print("[PASS] 0 circular dependencies, 0 layer boundary violations, 0 unresolved internal imports.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
