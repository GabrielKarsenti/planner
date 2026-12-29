"""Run with: python3 test_organize.py. What wasn't done moves forward, and nothing goes on the calendar until it's accepted."""
import json, sys, tempfile, threading, unittest
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
sys.argv = ["server.py"]
import server
from gcal import Google
from organize import Organizer, plan

T = "2030-01-10"
def item(id, day, **o): return {"id": id, "title": id, "kind": "plan", "next": "", "status": "To do", "area": "Projects", "project": "", "day": day, "time": "", "accepted": "", "minutes": 30, "due": "", "repeat": "", "split": False, **o}
def go(*items, **o): return plan(list(items), T, server.step, **o)


class Rules(unittest.TestCase):
    def test_unfinished_work_moves_to_today(self):
        self.assertEqual(go(item("a", "2030-01-08"), item("done", "2030-01-08", status="Done"), item("soon", "2030-01-12"), item("none", ""), item("week", "This week")), {"a": T})

    def test_a_full_day_passes_on_what_can_wait(self):
        got = go(item("due", "2030-01-09", minutes=200, due=T), item("small", "2030-01-09", minutes=90), item("big", "2030-01-09", minutes=90), weight=lambda i: 5 if i["id"] == "big" else 1)
        self.assertEqual(got, {"due": T, "big": T, "small": "2030-01-11"})

    def test_accepted_and_typed_times_stay_put(self):
        full = [item(f"x{n}", T, minutes=120, time="10:00", accepted="yes" if n else "") for n in range(3)]
        self.assertEqual(go(*full, item("a", T)), {"a": "2030-01-11"})

    def test_only_three_days_ahead(self):
        got = go(*[item(f"x{n}", T, minutes=300) for n in range(6)], item("far", "2030-01-20"))
        self.assertEqual(sorted(got.values()), ["", "", "2030-01-11", "2030-01-12", "2030-01-13"])
        self.assertNotIn("far", got)

    def test_later_and_tentative_wait(self):
        self.assertEqual(go(item("l", "2030-01-08", status="Later"), item("t", "2030-01-08", status="Tentative")), {})

    def test_never_past_a_deadline(self):
        got = go(*[item(f"x{n}", T, minutes=120, due="2030-01-11") for n in range(6)])
        self.assertTrue(got and all(d <= "2030-01-11" for d in got.values()))

    def test_steps_stay_in_order(self):
        got = go(item("Fan 1 - Build", T, minutes=200), item("Other", T, minutes=200, due=T), item("Fan 2 - Test", T, minutes=20))
        self.assertEqual(got, {"Fan 1 - Build": "2030-01-11", "Fan 2 - Test": "2030-01-11"})

    def test_a_missed_workout_moves_the_whole_cycle(self):
        gym = lambda n, day: item(f"Gym - {n}", day, area="Lifestyle", project="Gym", repeat="Every 3 days")
        self.assertEqual(go(gym("Upper", "2030-01-09"), gym("Lower", T), gym("Rest", "2030-01-11")), {"Gym - Upper": T, "Gym - Lower": "2030-01-11", "Gym - Rest": "2030-01-12"})
        self.assertEqual(go(gym("Rest", "2030-01-09"), gym("Upper", T), gym("Lower", "2030-01-11")), {"Gym - Rest": "2030-01-12"})

    def test_only_one_projects_active_plans_are_a_cycle(self):
        three = lambda n, day, **o: item(n, day, repeat="Every 3 days", **o)
        self.assertEqual(go(three("Water plants", "2030-01-11"), three("Stretch", "2030-01-08")), {"Stretch": T})
        self.assertEqual(go(three("Legs", "2029-12-01", project="Gym", status="Later"), three("Push", T, project="Gym")), {})

    def test_an_urgent_later_step_brings_the_earlier_one_along(self):
        self.assertEqual(go(item("Fan 1 - Build", T, minutes=200), item("Fan 2 - Test", T, minutes=200, due="2030-01-14")), {"Fan 2 - Test": "2030-01-11"})
        self.assertEqual(go(item("Big", T, minutes=290, due=T), item("Fan 1 - Build", "2030-01-09"), item("Fan 2 - Test", T, time="17:00", accepted="yes")), {"Fan 1 - Build": T})

    def test_other_repeats(self):
        got = go(item("day", "2030-01-07", repeat="Daily"), item("week", "2030-01-07", repeat="Weekly"), item("work", "2030-01-04", repeat="Weekdays"))
        self.assertEqual(got, {"day": T, "work": T})


class Whole(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory(dir="/tmp"); root = Path(self.dir.name); self.woke = 0
        for k in server.FOLDERS.values(): (root / k).mkdir(parents=True)
        self.v, self.data = server.Vault(root), root / "data"; self.data.mkdir()
        load = lambda n, d: json.loads((self.data / n).read_text()) if (self.data / n).exists() else d
        self.make = lambda rank: Organizer(self.v, SimpleNamespace(rank=rank), server.step, self.data, threading.RLock(), load, lambda p, b: p.write_bytes(b), lambda e, i: e, lambda: {})
        self.id = self.add(title="Old", day="2030-01-08", time="10:00", accepted="yes")

    def tearDown(self): self.dir.cleanup()
    def add(self, **f): return self.v.key(self.v.create({"fields": {"area": "Personal", **f}})[2])
    def get(self): return next(i for i in self.v.items() if i["id"] == self.id)
    def at(self, day, hour=9): return datetime(2030, 1, day, hour)

    def test_moves_once_a_day_and_can_be_undone(self):
        o = self.make(lambda t: 4); o.wake = lambda: setattr(self, "woke", self.woke + 1)
        self.assertEqual(o.run(self.at(10)), 1)
        i = self.get(); self.assertEqual((i["day"], i["time"], i["accepted"]), (T, "", "")); self.assertIsNone(Google.want(None, i, None))
        self.assertEqual((o.weight(i), len(o.state()["moved"]), self.woke), (4, 1, 1))
        self.v.take_back(o.state()["undo"])
        self.assertEqual((self.get()["day"], self.get()["accepted"], o.state()["moved"]), ("2030-01-08", "yes", []))
        self.assertEqual((o.run(self.at(10, 15)), o.run(self.at(11, 2)), self.make(lambda t: 4).run(self.at(10, 16))), (0, 0, 0))
        self.assertEqual(o.run(self.at(11)), 1)

    def test_a_move_made_in_google_wins(self):
        e = lambda day: {"id": "e", "title": "Old", "start": f"2030-01-{day}T10:00:00", "end": f"2030-01-{day}T10:30:00", "allDay": False, "free": False, "declined": False, "calendar": "c"}
        load = lambda n, d: json.loads((self.data / n).read_text()) if (self.data / n).exists() else d
        copy = lambda when: (self.data / "calendar.json").write_text(json.dumps({"status": "ok", "copied": when, "calendars": [], "events": [e("12")]}))
        (self.data / "google.json").write_text(json.dumps({self.id: {"title": "Old", "day": "2030-01-08", "time": "10:00", "minutes": 30, "repeat": "", "id": "e"}}))
        g = Google(self.v, self.data, None, threading.RLock(), lambda: {}, server.step, server.Bad, lambda p, b: p.write_bytes(b))
        o = self.make(lambda t: 3); o.ready = g.caught_up
        copy("2020-01-01T00:00:00Z"); self.assertEqual((o.run(self.at(10)), self.get()["day"]), (0, "2030-01-08"))  # an old copy can't say, so it waits
        copy(datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")); self.assertEqual(o.run(self.at(10)), 0)
        self.assertEqual((self.get()["day"], self.get()["time"], self.get()["accepted"]), ("2030-01-12", "10:00", "yes"))

    def test_only_an_accepted_task_becomes_an_event(self):
        load = {"status": "ok", "copied": "", "calendars": [{"id": "c", "title": "Me", "writable": True}], "events": []}; sent = []
        (self.data / "calendar.json").write_text(json.dumps(load))
        g = Google(self.v, self.data, None, threading.RLock(), lambda: {}, server.step, server.Bad, lambda p, b: p.write_bytes(b))
        g.calendar, g.ask = lambda c: "c", lambda ops: [sent.append(o) or {"id": "new"} for o in ops]
        day = f"{datetime.now().year + 1}-06-01"; self.v.update({"id": self.id, "changes": {"day": day, "accepted": ""}}); g.sync(); self.assertEqual(sent, [])
        self.v.update({"id": self.id, "changes": {"accepted": "yes"}}); g.sync()
        self.assertEqual([(o["do"], o["start"], o["allDay"]) for o in sent], [("create", f"{day}T10:00", False)])
        self.v.update({"id": self.id, "changes": {"accepted": ""}}); g.sync(); self.assertEqual((sent[-1]["do"], g.map), ("delete", {}))

    def test_works_without_the_model(self):
        o = self.make(lambda t: None); self.assertEqual((o.run(self.at(10)), o.weight(self.get())), (1, 3))

    def test_a_busy_calendar_leaves_less_room(self):
        iso = lambda h: self.at(10, h).astimezone().isoformat()
        e = {"start": iso(12), "end": iso(22), "allDay": False, "free": False, "declined": False, "calendar": "c"}
        (self.data / "calendar.json").write_text(json.dumps({"calendars": [{"id": "c", "title": "Me"}], "events": [e, {**e, "start": iso(13), "end": iso(15)}]}))
        room = self.make(lambda t: 3).rooms([], self.at(10, 8)); self.assertEqual((room(T), room("2030-01-11")), (180, 780))

    def test_tentative_leaves_the_calendar(self):
        self.v.update({"id": self.id, "changes": {"day": T, "time": "10:00", "accepted": "yes"}})
        self.v.update({"id": self.id, "changes": {"status": "Tentative"}})
        i = self.get(); self.assertEqual((i["status"], i["day"], i["time"], i["accepted"]), ("Tentative", "", "", ""))
        self.v.update({"id": self.id, "changes": {"day": T}}); self.assertEqual((self.get()["status"], self.get()["day"]), ("To do", T))
        self.v.update({"id": self.id, "changes": {"status": "Later"}}); self.assertEqual((self.get()["status"], self.get()["day"]), ("Later", T))

    def test_accepting_needs_a_day_and_a_time(self):
        with self.assertRaises(server.Bad): self.add(title="No time", day=T, accepted="yes")
        self.assertTrue(Google.want(None, self.get(), None)["time"])
        self.v.update({"id": self.id, "changes": {"day": T}}); self.assertEqual(self.get()["accepted"], "yes")
        self.v.update({"id": self.id, "changes": {"time": ""}}); self.assertEqual(self.get()["accepted"], "")
        self.v.update({"id": self.id, "changes": {"time": "11:00"}}); self.assertIsNone(Google.want(None, self.get(), None))
        self.assertNotIn("accepted", self.v.create({"fields": {"title": "Plain", "day": T}})[2].read_text())


if __name__ == "__main__": unittest.main()
