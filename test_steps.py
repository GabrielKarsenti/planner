"""Run with: python3 test_steps.py. Steps of an Open Work note show up as their own to-dos, in a pretend vault."""
import sys, tempfile, unittest
from pathlib import Path
from types import SimpleNamespace
sys.argv = ["server.py"]
import server
from gcal import Google


class Steps(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory(dir="/tmp"); root = Path(self.dir.name)
        for k in server.FOLDERS.values(): (root / k).mkdir(parents=True)
        self.v = server.Vault(root)
        for n in ("Fan - Test it", "Other - Thing"):
            (root / "Open Work/Open Items" / f"{n}.md").write_text('---\ntype: open-item\nstatus: Needs me\nproject: Fan\nnext: "Plan more."\nday: 2030-01-02\ntime: "09:00"\naccepted: yes\nminutes: 15\n---\nBody\n')
        self.a, self.b = (self.add(f"Fan {n} - Step", "Fan - Test it") for n in (1, 2))

    def tearDown(self): self.dir.cleanup()
    def add(self, title, parent): return self.v.key(self.v.create({"fields": {"title": title, "area": "Projects", "day": "2030-01-01", "time": "10:00", "accepted": "yes", "part_of": parent}})[2])
    def shown(self): return [i["title"] for i in self.v.items() if not i["split"] and i["status"] != "Done"]
    def calendar(self): return [i["title"] for i in self.v.items() if i["status"] != "Done" and Google.want(None, i, None)]

    def test_steps_replace_their_note_until_done(self):
        self.assertCountEqual(self.shown(), ["Other - Thing", "Fan 1 - Step", "Fan 2 - Step"])
        self.assertCountEqual(self.calendar(), self.shown())
        self.v.finish({"id": self.a}); self.assertCountEqual(self.shown(), ["Other - Thing", "Fan 2 - Step"])
        self.v.finish({"id": self.b}); self.assertCountEqual(self.shown(), ["Other - Thing", "Fan - Test it"])
        self.assertCountEqual(self.calendar(), self.shown())
        self.v.update({"id": self.b, "changes": {"status": "To do"}}); self.assertNotIn("Fan - Test it", self.shown())

    def test_link_survives_edits_and_must_exist(self):
        path = self.v.update({"id": self.a, "changes": {"title": "Fan 1 - New name", "minutes": 20}})[2]
        self.assertIn('part_of: "[[Fan - Test it]]"', path.read_text())
        with self.assertRaises(server.Bad): self.add("Lost", "No such note")

    def test_plain_plans_have_no_extra_line(self):
        self.assertNotIn("part_of", self.v.create({"fields": {"title": "Milk"}})[2].read_text())


if __name__ == "__main__": unittest.main()
