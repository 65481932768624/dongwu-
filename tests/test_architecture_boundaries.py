import unittest

from scripts.check_architecture import check_architecture


class ArchitectureBoundariesTest(unittest.TestCase):
    def test_zero_cycles_and_strict_layered_boundaries(self):
        report = check_architecture()
        self.assertGreaterEqual(report["backend_modules"], 25)
        self.assertGreaterEqual(report["frontend_modules"], 60)
        self.assertEqual(report["backend_cycles"], [], f"Backend cycles: {report['backend_cycles']}")
        self.assertEqual(report["frontend_cycles"], [], f"Frontend cycles: {report['frontend_cycles']}")
        self.assertEqual(
            report["violations"],
            [],
            "Architecture layer violations detected:\n" + "\n".join(report["violations"]),
        )


if __name__ == "__main__":
    unittest.main()
