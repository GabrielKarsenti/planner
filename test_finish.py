"""When something was finished: python3 -m unittest test_finish"""
import tempfile, unittest
from datetime import date, datetime, timedelta
from pathlib import Path
import server


class Finish(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory(); root = Path(self.t.name)
        for d in ("Open Work/Open Items", "Open Work/Planner Items"): (root / d).mkdir(parents=True)
        self.v, self.root, self.today = server.Vault(root), root, date.today().isoformat()
    def tearDown(self): self.t.cleanup()
    def add(self, **f): return self.v.change([{"op": "create", "fields": f}])["ids"][0]
    def item(self, id_): return next(i for i in self.v.items() if i["id"] == id_)
    def text(self, id_): return (self.root / "Open Work/Planner Items" / id_.split("/")[1]).read_text()

    def test_done_is_when_it_ended(self):
        a = self.add(title="Essay", day=self.today, time="23:15", minutes=60)
        lo = datetime.now().strftime("%H:%M"); self.v.change([{"op": "finish", "id": a}]); hi = datetime.now().strftime("%H:%M")
        i = self.item(a)
        self.assertEqual((i["status"], i["done"], i["time"]), ("Done", self.today, "23:15")); self.assertIn(i["ended"], (lo, hi))
        self.v.change([{"op": "update", "id": a, "changes": {"ended": "17:00", "took": 45}}])
        self.assertIn('ended: "17:00"', self.text(a)); self.assertEqual(self.item(a)["took"], 45)
        self.v.change([{"op": "update", "id": a, "changes": {"status": "To do"}}])
        self.assertEqual((self.item(a)["ended"], self.item(a)["done"]), ("", ""))

    def test_a_repeating_plan_keeps_every_round(self):
        a = self.add(title="Gym", day=self.today, time="18:15", minutes=75, repeat="Every 3 days", notes="Bench first")
        was = self.text(a)
        undo = self.v.change([{"op": "finish", "id": a, "ended": "17:00", "took": 60}])["undo"]
        i = self.item(a)
        self.assertEqual((i["status"], i["day"], i["time"]), ("To do", (date.today() + timedelta(3)).isoformat(), "18:15"))
        self.assertEqual(i["log"], [{"done": self.today, "ended": "17:00", "took": 60}])
        self.assertTrue(self.text(a).endswith(f"Bench first\n\n## Done\n\n- {self.today}, 4:00 PM to 5:00 PM\n"))
        self.v.take_back(undo); self.assertEqual(self.text(a), was)
        self.v.change([{"op": "finish", "id": a}]); self.v.change([{"op": "finish", "id": a, "ended": "12:05"}])
        i = self.item(a); self.assertEqual((len(i["log"]), i["log"][0]["ended"], i["log"][0]["took"]), (2, "12:05", 75))
        yesterday = (date.today() - timedelta(1)).isoformat()
        self.v.change([{"op": "session", "id": a, "was": i["log"][0], "done": yesterday, "ended": "11:30", "took": 20}])
        self.assertEqual(self.item(a)["log"][0], {"done": yesterday, "ended": "11:30", "took": 20})
        self.assertIn(f"\ndone: {self.today}\n", self.text(a))
        with self.assertRaises(server.Bad): self.v.change([{"op": "session", "id": a, "was": i["log"][0], "took": 5}])

    def test_just_after_midnight_starts_at_midnight(self):
        self.assertEqual(server.session("2026-12-29", "00:20", 60), "- 2026-12-29, 12:00 AM to 12:20 AM")

    def test_open_work_gets_the_day_with_the_time(self):
        p = self.root / "Open Work/Open Items/Fan - Print it.md"; p.write_text("---\ntype: open-item\nstatus: Needs me\nnext: Print\n---\nhi\n")
        self.v.change([{"op": "finish", "id": "open/Fan - Print it.md"}])
        self.assertRegex(p.read_text(), rf'done: {self.today}\nended: "\d\d:\d\d"')
        for bad in ("25:00", "5 PM"):
            with self.assertRaises(server.Bad): self.v.change([{"op": "update", "id": "open/Fan - Print it.md", "changes": {"ended": bad}}])


class Calendar(unittest.TestCase):
    def test_a_logged_round_is_not_shown_twice(self):
        import gcal
        from types import SimpleNamespace
        g = SimpleNamespace(map={"gym": {"id": "E", "repeat": "Every 3 days"}})
        ev = lambda day: {"id": f"E/{day}", "start": f"{day}T18:15:00"}
        item = {"id": "gym", "day": "2027-01-01", "log": [{"done": "2026-12-29", "ended": "17:00", "took": 60}]}
        left = gcal.Google.others(g, [ev("2026-12-26"), ev("2026-12-29"), ev("2027-01-01")], [item])
        self.assertEqual([e["id"] for e in left], ["E/2026-12-26"])


if __name__ == "__main__": unittest.main()
