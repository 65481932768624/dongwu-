from pathlib import Path
import tempfile
import unittest

from scripts.check_architecture import (
    ROOT,
    check_architecture,
    collect_backend_graph,
    collect_frontend_graph,
)


class ArchitectureBoundariesTest(unittest.TestCase):
    def test_zero_cycles_and_strict_layered_boundaries(self):
        report = check_architecture()
        self.assertGreaterEqual(report["backend_modules"], 60)
        self.assertGreaterEqual(report["frontend_modules"], 110)
        self.assertEqual(report["backend_cycles"], [], f"Backend cycles: {report['backend_cycles']}")
        self.assertEqual(report["frontend_cycles"], [], f"Frontend cycles: {report['frontend_cycles']}")
        self.assertEqual(
            report["unresolved_internal_imports"],
            [],
            f"Unresolved internal imports: {report['unresolved_internal_imports']}",
        )
        self.assertEqual(
            report["violations"],
            [],
            "Architecture layer violations detected:\n" + "\n".join(report["violations"]),
        )
        for key in (
            "backend_max_fanout_by_layer",
            "frontend_max_fanout_by_layer",
            "backend_hotspots",
            "frontend_hotspots",
            "unresolved_internal_imports",
        ):
            self.assertIn(key, report)
        self.assertEqual(len(report["backend_hotspots"]), 10)
        self.assertEqual(len(report["frontend_hotspots"]), 10)

    def test_v21_decoupled_submodules_classified_in_expected_layers(self):
        _, py_layers = collect_backend_graph()
        _, ts_layers = collect_frontend_graph()

        expected_backend = {
            "app.engines.agent_tools.actions": "L2_ENGINES",  # actions/__init__.py
            "app.engines.agent_tools.actions.plan_academic": "L2_ENGINES",
            "app.engines.agent_tools.actions.outreach_calendar": "L2_ENGINES",
            "app.engines.agent_tools.actions.shortcuts": "L2_ENGINES",
            "app.engines.agent_tools.tool_descriptors": "L2_ENGINES",
            "app.llm.turn_orchestration": "L3_LLM",
        }
        for mod, layer in expected_backend.items():
            self.assertEqual(py_layers.get(mod), layer, f"Backend module {mod} misclassified")

        expected_frontend = {
            "lib/core/weeklyPlanStore": "L1_CORE",
            "lib/core/workloadClash": "L1_CORE",
            "components/advisor/artifacts/shared": "L5_UI",
            "lib/core/actions/planMath": "L1_CORE",
            "lib/core/actions/validators": "L1_CORE",
            "lib/core/actions/builders": "L1_CORE",
            "lib/static/staticTurnHelpers": "L2_STATIC",
            "components/advisor/artifacts/WeeklyPlanCard": "L5_UI",
            "components/advisor/artifacts/OutreachEmailCard": "L5_UI",
            "components/advisor/artifacts/CreditChecklistCard": "L5_UI",
            "components/advisor/artifacts/CompareAndShortcutCards": "L5_UI",
            "components/advisor/artifacts/CompetitionIcsCard": "L5_UI",
            "components/advisor/AdvisorReplySection": "L5_UI",
            "components/counselor/CounselorGovernancePanels": "L5_UI",
        }
        for mod, layer in expected_frontend.items():
            self.assertEqual(ts_layers.get(mod), layer, f"Frontend module {mod} misclassified")

    def test_v25_wave5_submodules_classified_in_expected_layers(self):
        _, py_layers = collect_backend_graph()
        _, ts_layers = collect_frontend_graph()

        expected_backend = {
            "app.engines.agent_tools.memory_guardrail": "L2_ENGINES",
            "app.llm.react_helpers": "L3_LLM",
            "app.llm.react_runtime": "L3_LLM",
        }
        for mod, layer in expected_backend.items():
            self.assertEqual(py_layers.get(mod), layer, f"Backend module {mod} misclassified")

        expected_frontend = {
            # L0_TYPES
            "types/agentMemory": "L0_TYPES",
            "types/agentPlan": "L0_TYPES",
            "types/agentAudit": "L0_TYPES",
            "types/agentStream": "L0_TYPES",
            # L1_CORE
            "lib/core/longTermMemory": "L1_CORE",
            "lib/core/agentStreamReducer": "L1_CORE",
            "lib/core/agentEventValidation": "L1_CORE",
            "lib/core/agentAuditExport": "L1_CORE",
            "lib/core/artifactCheckpoint": "L1_CORE",
            "lib/core/citationSafety": "L1_CORE",
            "lib/core/calendarTaskRouting": "L1_CORE",
            # L2_STATIC
            "lib/static/staticReadTools": "L2_STATIC",
            "lib/static/staticArtifactTools": "L2_STATIC",
            "lib/static/staticToolExecutor": "L2_STATIC",
            # L3_ADAPTER
            "lib/adapter/agentSseTransport": "L3_ADAPTER",
            "lib/adapter/nativeCompletionClient": "L3_ADAPTER",
            # L4_STATE
            "lib/state/useAgentPersistence": "L4_STATE",
            "lib/state/useAgentMemory": "L4_STATE",
            "lib/state/useArtifactActions": "L4_STATE",
            "lib/state/useAgentSession": "L4_STATE",
            # L5_UI
            "components/agent/agentUiTypes": "L5_UI",
            "components/agent/AgentEngineModal": "L5_UI",
            "components/agent/AgentMessageTurns": "L5_UI",
            "components/agent/AgentComposerBar": "L5_UI",
            "components/agent/AgentMemoryDrawer": "L5_UI",
            "components/agent/AgentTransparencyModal": "L5_UI",
            "components/agent/EvidenceCitationPopover": "L5_UI",
            "components/agent/AgentLibraryStage": "L5_UI",
            "components/agent/AgentShellOverlays": "L5_UI",
            "components/agent/canvases/WeeklyPlanCanvas": "L5_UI",
            "components/agent/canvases/OutreachCanvas": "L5_UI",
            "components/agent/canvases/AcademicChecklistCanvas": "L5_UI",
            "components/agent/canvases/GpaDiagnosticCanvas": "L5_UI",
        }
        for mod, layer in expected_frontend.items():
            self.assertEqual(ts_layers.get(mod), layer, f"Frontend module {mod} misclassified")

    def test_zero_reverse_imports_across_decoupled_helpers(self):
        py_graph, _ = collect_backend_graph()
        ts_graph, _ = collect_frontend_graph()

        self.assertNotIn("app.llm.react_runtime", py_graph["app.llm.react_helpers"])
        self.assertNotIn("lib/static/staticToolExecutor", ts_graph["lib/static/staticReadTools"])
        self.assertNotIn("lib/static/staticToolExecutor", ts_graph["lib/static/staticArtifactTools"])

        for state_child in (
            "lib/state/useAgentPersistence",
            "lib/state/useAgentMemory",
            "lib/state/useArtifactActions",
        ):
            self.assertNotIn("lib/state/useAgentSession", ts_graph[state_child])

        for canvas_child in (
            "components/agent/canvases/WeeklyPlanCanvas",
            "components/agent/canvases/OutreachCanvas",
            "components/agent/canvases/AcademicChecklistCanvas",
            "components/agent/canvases/GpaDiagnosticCanvas",
        ):
            self.assertNotIn("components/agent/ArtifactCanvasPanel", ts_graph[canvas_child])

        for shell_child in (
            "components/agent/AgentLibraryStage",
            "components/agent/AgentShellOverlays",
        ):
            self.assertNotIn("components/agent/AgentWorkspaceShell", ts_graph[shell_child])

        for wb_child in (
            "components/agent/AgentEngineModal",
            "components/agent/AgentMessageTurns",
            "components/agent/AgentComposerBar",
            "components/agent/AgentMemoryDrawer",
        ):
            self.assertNotIn("components/agent/AgentChatWorkbench", ts_graph[wb_child])

    def test_v25_refactored_hotspot_line_and_fanout_budgets(self):
        py_graph, _ = collect_backend_graph()
        ts_graph, _ = collect_frontend_graph()

        backend_budgets = {
            "app.llm.react_runtime": (ROOT / "backend/app/llm/react_runtime.py", 260, 9),
        }
        for mod, (path, max_lines, max_fanout) in backend_budgets.items():
            lines = len(path.read_text(encoding="utf-8").splitlines())
            fanout = len(py_graph[mod])
            self.assertLessEqual(lines, max_lines, f"{mod} grew to {lines} lines (budget <= {max_lines})")
            self.assertLessEqual(fanout, max_fanout, f"{mod} fan-out grew to {fanout} (budget <= {max_fanout})")

        frontend_budgets = {
            "components/agent/AgentChatWorkbench": (
                ROOT / "frontend/src/components/agent/AgentChatWorkbench.tsx", 280, 12,
            ),
            "components/agent/ArtifactCanvasPanel": (
                ROOT / "frontend/src/components/agent/ArtifactCanvasPanel.tsx", 180, 10,
            ),
            "lib/state/useAgentSession": (
                ROOT / "frontend/src/lib/state/useAgentSession.ts", 360, 12,
            ),
            "lib/static/staticToolExecutor": (
                ROOT / "frontend/src/lib/static/staticToolExecutor.ts", 180, 8,
            ),
            "components/agent/AgentWorkspaceShell": (
                ROOT / "frontend/src/components/agent/AgentWorkspaceShell.tsx", 300, 16,
            ),
        }
        for mod, (path, max_lines, max_fanout) in frontend_budgets.items():
            lines = len(path.read_text(encoding="utf-8").splitlines())
            fanout = len(ts_graph[mod])
            self.assertLessEqual(lines, max_lines, f"{mod} grew to {lines} lines (budget <= {max_lines})")
            self.assertLessEqual(fanout, max_fanout, f"{mod} AST fan-out grew to {fanout} (budget <= {max_fanout})")

    def test_real_ts_ast_catches_dynamic_bypass_type_reverse_and_unresolved(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_root = Path(tmp)
            (tmp_root / "backend" / "app").mkdir(parents=True)
            (tmp_root / "backend" / "app" / "__init__.py").write_text("", encoding="utf-8")

            src = tmp_root / "frontend" / "src"
            (src / "types").mkdir(parents=True)
            (src / "lib" / "core").mkdir(parents=True)
            (src / "lib" / "static").mkdir(parents=True)
            (src / "components").mkdir(parents=True)

            (src / "lib" / "core" / "helper.ts").write_text("export type Foo = string;\n", encoding="utf-8")
            (src / "lib" / "static" / "engine.ts").write_text("export const run = () => 1;\n", encoding="utf-8")
            # L0_TYPES -> L1_CORE via ImportTypeNode
            (src / "types" / "badType.ts").write_text(
                'export type Leak = import("@/lib/core/helper").Foo;\n', encoding="utf-8"
            )
            # L5_UI -> L2_STATIC via dynamic import() + unresolved internal import
            (src / "components" / "BadView.tsx").write_text(
                'export async function load() { return import("@/lib/static/engine"); }\n'
                'import { missing } from "./doesNotExist";\n'
                "export const x = missing;\n",
                encoding="utf-8",
            )

            report = check_architecture(tmp_root)
            joined = "\n".join(report["violations"])
            self.assertIn("[FRONTEND LAYER] types/badType (L0_TYPES) -> lib/core/helper (L1_CORE)", joined)
            self.assertIn("[FRONTEND BYPASS] components/BadView (L5_UI) imports static layer lib/static/engine", joined)
            self.assertIn("[FRONTEND UNRESOLVED] components/BadView:2 -> ./doesNotExist", joined)
            self.assertEqual(len(report["unresolved_internal_imports"]), 1)


if __name__ == "__main__":
    unittest.main()
