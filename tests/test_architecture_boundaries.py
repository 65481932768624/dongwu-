import unittest

from scripts.check_architecture import (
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
            report["violations"],
            [],
            "Architecture layer violations detected:\n" + "\n".join(report["violations"]),
        )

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


if __name__ == "__main__":
    unittest.main()
