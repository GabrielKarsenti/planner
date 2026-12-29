"""Run with: python3 test_colors.py"""
import json, tempfile, unittest
from pathlib import Path
from colors import Colors, PALETTE, alike

class ColorsTest(unittest.TestCase):
    def setUp(self):
        self.path = Path(tempfile.mkdtemp()) / "colors.json"
        self.c = Colors(self.path, lambda p, b: p.write_bytes(b))
    def test_all_different_and_steady(self):
        a = self.c.of([f"Project {n}" for n in range(30)])
        self.assertEqual(len({v["color"] for v in a.values()}), 30)
        again = Colors(self.path, lambda p, b: p.write_bytes(b)).of(["New one", *reversed(list(a))])
        self.assertEqual({n: again[n] for n in a}, a)
        self.assertNotIn(again["New one"]["color"], {v["color"] for v in a.values()})
    def test_pick_and_go_back(self):
        first = self.c.of(["Swoop"])["Swoop"]["color"]
        self.assertEqual(self.c.pick({"Swoop": "#ABCDEF"}), "")
        self.assertEqual(self.c.of(["Swoop"])["Swoop"], {"color": "#abcdef", "own": True})
        self.c.pick({"Swoop": ""})
        self.assertEqual(self.c.of(["Swoop"])["Swoop"], {"color": first, "own": False})
    def test_refuses_anything_else(self):
        self.c.of(["Swoop"])
        for bad in ({"Swoop": "red"}, {"Swoop": "#fff}"}, {"Nope": "#ffffff"}, {"Swoop": 5}, "x"): self.assertTrue(self.c.pick(bad))
    def test_calendar_keeps_its_own(self): self.assertEqual(self.c.of(["Work"], {"Work": "#CB30E0"})["Work"]["color"], "#cb30e0")
    def test_projects_stay_clear_of_calendar_colors(self):
        given = {"Work": PALETTE[0], "Team": "#4986e7"}
        got = self.c.of(["Swoop", "Tutoring", "Gym", *given], given)
        for n in ("Swoop", "Tutoring", "Gym"): self.assertFalse(any(alike(got[n]["color"], c) for c in given.values()), n)
    def test_one_event(self):
        self.c.of(["Work"])
        self.assertEqual(self.c.pick({"event:abc@google.com": "#ABCDEF"}), "")
        self.assertEqual(Colors(self.path, lambda p, b: p.write_bytes(b)).of(["Work"])["event:abc@google.com"], {"color": "#abcdef", "own": True})
        self.assertEqual(self.c.pick({"event:abc@google.com": ""}), "")
        self.assertEqual(list(self.c.of(["Work"])), ["Work"])
        for bad in ("event:", "events:x", "event:" + "x" * 500): self.assertTrue(self.c.pick({bad: "#ffffff"}))
    def test_broken_file(self):
        self.path.write_text('{"first": {"A": "nope"}, "own": []}')
        self.assertIn(Colors(self.path, lambda p, b: p.write_bytes(b)).of(["A"])["A"]["color"], PALETTE)

unittest.main()
