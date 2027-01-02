"""The phone and the Mac changing the same tasks: at once, hours apart, sent twice, and with the daily tidy in between. Also days that are too full, and deadlines.

Run it with `python3 test_away.py`. It makes its own notes in a temporary folder."""
import json, random, sys, tempfile, threading, time, unittest
from datetime import date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

sys.argv = ["server.py"]
import server
from organize import FULL, Organizer
from phone import Phone

DAY = lambda n=0: (date.today() + timedelta(n)).isoformat()
MODEL = SimpleNamespace(rank=lambda t: 3)


class Away(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir="/tmp"); self.addCleanup(self.tmp.cleanup)
        self.root, self.data = Path(self.tmp.name) / "vault", Path(self.tmp.name) / "data"; self.data.mkdir()
        for f in server.FOLDERS.values(): (self.root / f).mkdir(parents=True)
        self.start()

    def start(self):
        self.v, self.bad = server.Vault(self.root, self.data), []
        def load(name, default):
            try: return json.loads((self.data / name).read_text())
            except (OSError, ValueError): return default
        self.o = Organizer(self.v, MODEL, server.step, self.data, server.LOCK, load, server.write, lambda e, i: e, lambda: {"dayEnd": 23})
        self.v.renamed = self.o.renamed
        self.p = Phone(self.v, lambda: {}, lambda: None, self.data, server.LOCK, load, server.write, server.Bad, lambda: self.o.trail())

    def make(self, title, **f): return self.v.change([{"op": "create", "fields": {"title": title, **f}}])["ids"][0]
    def get(self, title): return next(i for i in self.v.items() if i["title"] == title)
    def mac(self, name, /, **c): self.v.change([{"op": "update", "id": f"plan/{name}.md", "changes": c}])
    def send(self, *ops, key=None, at=None): return self.p.change({"key": key or f"phone-{random.getrandbits(60):x}", "ops": list(ops), **({"at": at} if at else {})})
    def finish(self, title, **more): return {"op": "finish", "id": f"plan/{title}.md", **more}
    def update(self, title, was, **c): return {"op": "update", "id": f"plan/{title}.md", "changes": c, "was": was}
    def refused(self, *ops, **more):
        before = [(i["id"], i["day"], i["time"], i["status"]) for i in self.v.items()]
        with self.assertRaises(server.Bad) as e: self.send(*ops, **more)
        self.assertEqual([(i["id"], i["day"], i["time"], i["status"]) for i in self.v.items()], before); return str(e.exception)
    def tidy(self, n=0): self.o.saved.pop("day", None); return self.o.run(datetime.now().replace(hour=8) + timedelta(n))
    def at(self, day, clock): return datetime.fromisoformat(f"{DAY(day)}T{clock}").timestamp()


class Both(Away):
    def test_the_same_task_moved_on_both(self):
        self.make("A", day=DAY()); self.mac("A", day=DAY(1))
        self.assertIn("changed on the Mac first", self.refused(self.update("A", {"day": DAY()}, day=DAY(2)))); self.assertEqual(self.get("A")["day"], DAY(1))

    def test_changed_again_after_an_undo_the_phone_has_not_seen(self):
        """The Mac took his change back, but the phone still shows it. What he does next isn't refused because of his own undo."""
        for again in (False, True):
            name = f"U{again:d}"; self.make(name, day=DAY(), minutes=30); move = self.update(name, {"day": DAY(), "status": "To do"}, day=DAY(7))
            self.send(move, key=f"phone-undo-{again:d}"); self.p.undo({"key": f"phone-undo-{again:d}"}); self.assertEqual(self.get(name)["day"], DAY())
            if again: self.start()  # and the planner started again in between
            self.send(self.update(name, {"day": DAY(7), "status": "To do"}, day=DAY(2))); self.assertEqual(self.get(name)["day"], DAY(2))
            self.assertIn("changed on the Mac first", self.refused(self.update(name, {"day": DAY(7)}, day=DAY(3))))  # only for the undo itself
        self.make("M", day=DAY()); self.send(self.update("M", {"day": DAY()}, day=DAY(7)), key="phone-undo-3"); self.p.undo({"key": "phone-undo-3"}); self.mac("M", day=DAY(1))
        self.assertIn("changed on the Mac first", self.refused(self.update("M", {"day": DAY(7)}, day=DAY(2)))); self.assertEqual(self.get("M")["day"], DAY(1))
        self.make("R", day=DAY(), repeat="Daily"); self.send(self.finish("R", was={"day": DAY()}), key="phone-undo-4"); self.p.undo({"key": "phone-undo-4"})
        self.refused(self.finish("R", was={"day": DAY(1)})); self.assertEqual(self.get("R")["day"], DAY())  # a round he can't have meant isn't finished

    def test_different_parts_of_one_task(self):
        self.make("A", day=DAY()); self.mac("A", minutes=45); self.send(self.update("A", {"day": DAY()}, day=DAY(2)))
        self.assertEqual((self.get("A")["day"], self.get("A")["minutes"]), (DAY(2), 45))

    def test_finished_on_both(self):
        self.make("A", day=DAY()); self.v.change([self.finish("A", done=DAY(-1), ended="20:00")]); self.send(self.finish("A"))
        self.assertEqual((self.get("A")["done"], self.get("A")["ended"]), (DAY(-1), "20:00"))
        self.make("R", day=DAY(), repeat="Daily"); self.v.change([self.finish("R")]); self.refused(self.finish("R", was={"day": DAY()}))
        self.assertEqual((self.get("R")["day"], len(self.get("R")["log"])), (DAY(1), 1))

    def test_renamed_on_the_mac(self):
        self.make("A", day=DAY()); self.mac("A", title="B"); self.send(self.finish("A")); self.assertEqual(self.get("B")["status"], "Done")
        self.make("C", day=DAY()); self.mac("C", title="D"); self.start(); self.send(self.update("C", {"day": DAY()}, day=DAY(3))); self.assertEqual(self.get("D")["day"], DAY(3))

    def test_removed_on_the_mac(self):
        self.make("A"); self.v.change([{"op": "delete", "id": "plan/A.md"}]); self.refused(self.finish("A")); self.refused(self.update("A", {"day": ""}, day=DAY()))

    def test_a_task_the_phone_added_and_changed_before_it_heard_back(self):
        self.make("Milk"); self.send({"op": "create", "fields": {"title": "Milk"}}, key="phone-aaaa-bbbb"); self.start()
        self.send(self.update("x", {"day": ""}, day=DAY(1)) | {"id": "new/phone-aaaa-bbbb-0"} if sys.version_info >= (3, 9) else {}); self.assertEqual(sorted((i["id"], i["day"]) for i in self.v.items()), [("plan/Milk 2.md", DAY(1)), ("plan/Milk.md", "")])

    def test_at_the_very_same_time(self):
        """Eight at once, half of them like the phone. Each change is there completely or was refused, and no task is lost or doubled."""
        for n in range(6): self.make(f"T{n}", day=DAY())
        self.make("R", day=DAY(), repeat="Daily"); saved, refused, wrong = [], [], []
        def go(seed):
            r = random.Random(seed)
            for n in range(40):
                t, d, was = f"T{r.randrange(6)}", DAY(r.randrange(1, 9)), self.get("R") if r.random() < .2 else None
                try:
                    if was: self.send(self.finish("R", was={"day": was["day"]}))
                    elif seed % 2: i = self.get(t); self.send(self.update(t, {"day": i["day"]}, day=d, minutes=30 + n))
                    else: self.mac(t, day=d, time=f"{r.randrange(8, 20):02}:00")
                    saved.append("R" if was else t)
                except server.Bad as e: refused.append(str(e))
                except Exception as e: wrong.append(repr(e))
        all_ = [threading.Thread(target=go, args=(s,)) for s in range(8)]; [t.start() for t in all_]; [t.join() for t in all_]
        self.assertEqual(wrong, []); self.assertTrue(all("changed on the Mac first" in x for x in refused), set(refused)); self.assertGreater(len(saved), 100)
        items = self.v.items(); self.assertEqual(sorted(i["title"] for i in items), ["R"] + [f"T{n}" for n in range(6)])
        self.assertEqual(len(self.get("R")["log"]), min(60, saved.count("R"))); self.assertEqual(self.get("R")["day"], DAY(saved.count("R")))

    def test_the_same_change_from_many_lines_at_once(self):
        ops, got = [{"op": "create", "fields": {"title": "Milk"}}], []
        all_ = [threading.Thread(target=lambda: got.append(self.send(*ops, key="phone-aaaa-bbbb"))) for _ in range(12)]; [t.start() for t in all_]; [t.join() for t in all_]
        self.assertEqual(len(self.v.items()), 1); self.assertEqual(len({json.dumps(g) for g in got}), 1)


class Asleep(Away):
    """The phone was used while the Mac slept. The Mac hears about it later, mostly after its daily tidy."""
    def test_finished_last_night(self):
        self.make("A", day=DAY(-1)); self.send(self.finish("A"), at=self.at(-1, "22:15")); self.assertEqual((self.get("A")["done"], self.get("A")["ended"]), (DAY(-1), "22:15"))
        self.make("B", day=DAY(-1)); self.send(self.update("B", {"status": "To do"}, status="Done"), at=self.at(-1, "22:15")); self.assertEqual(self.get("B")["done"], DAY(-1))

    def test_a_clock_that_is_wrong(self):
        for n, at in enumerate((time.time() + 9e5, -5, "soon", True, 1e300, float("nan"))): self.make(f"A{n}"); self.send(self.finish(f"A{n}"), at=at); self.assertEqual(self.get(f"A{n}")["done"], DAY())
        self.make("Old"); self.send(self.finish("Old"), at=1); self.assertEqual(self.get("Old")["done"], DAY(-30))

    def test_a_day_the_tidy_changed_is_no_reason_to_refuse(self):
        self.make("A", day=DAY(-1), time="14:00"); self.tidy(); self.assertEqual((self.get("A")["day"], self.get("A")["time"]), (DAY(), ""))
        self.send(self.update("A", {"day": DAY(-1)}, day=DAY(2))); self.assertEqual(self.get("A")["day"], DAY(2))

    def test_but_his_own_change_after_it_is(self):
        self.make("A", day=DAY(-1)); self.tidy(); self.mac("A", day=DAY(3)); self.refused(self.update("A", {"day": DAY(-1)}, day=DAY(2)))

    def test_a_time_picked_for_a_day_that_is_over(self):
        self.make("A", day=DAY(-1)); self.tidy()
        self.assertIn("moved to another day", self.refused(self.update("A", {"day": DAY(-1), "time": ""}, time="16:00", accepted="yes"))); self.assertEqual(self.get("A")["accepted"], "")
        self.send(self.update("A", {"day": DAY(-1), "time": ""}, day=DAY(1), time="16:00", accepted="yes")); self.assertEqual((self.get("A")["day"], self.get("A")["accepted"]), (DAY(1), "yes"))

    def gym(self): return [(t, self.get(t)["day"]) for t in ("Lower", "Rest", "Upper")]
    def test_a_workout_finished_on_time_does_not_move_the_cycle(self):
        for n, t in enumerate(("Lower", "Rest", "Upper")): self.make(t, area="Lifestyle", project="Gym", repeat="Every 3 days", day=DAY(n - 1), due=DAY(n - 1))
        self.tidy(); self.assertEqual(self.gym(), [("Lower", DAY()), ("Rest", DAY(1)), ("Upper", DAY(2))])
        r = self.send(self.finish("Lower", was={"day": DAY(-1)}), at=self.at(-1, "19:00")); self.assertEqual(self.gym(), [("Lower", DAY(2)), ("Rest", DAY()), ("Upper", DAY(1))])
        self.assertEqual([self.get(t)["due"] for t in ("Lower", "Rest", "Upper")], [DAY(2), DAY(), DAY(1)]); self.assertEqual(self.get("Lower")["log"][0]["done"], DAY(-1))
        self.p.undo({"token": r["undo"]}); self.assertEqual(self.gym(), [("Lower", DAY()), ("Rest", DAY(1)), ("Upper", DAY(2))])
        self.send(self.finish("Lower", was={"day": DAY(-1)}), at=time.time()); self.assertEqual(self.gym(), [("Lower", DAY(3)), ("Rest", DAY(1)), ("Upper", DAY(2))])  # finished after the tidy, so it really was a day late

    def test_finished_between_two_tidies(self):
        self.make("A", repeat="Daily", day=DAY(-2)); self.tidy(-1); self.tidy(); self.assertEqual(self.get("A")["day"], DAY())
        trail = self.o.saved["trail"]["plan/A.md"]; self.assertEqual([x["day"] for _, x in trail], [DAY(-2), DAY(-1), DAY()])
        for n, t in enumerate(trail[1:]): t[0] = self.at(n - 1, "08:00")
        self.send(self.finish("A", was={"day": DAY(-2)}), at=self.at(-1, "21:00")); self.assertEqual(self.get("A")["day"], DAY())

    def test_undone_on_the_phone_before_it_arrived(self):
        self.make("A"); self.p.undo({"key": "phone-aaaa-bbbb"}); self.send(self.finish("A"), key="phone-aaaa-bbbb"); self.assertEqual(self.get("A")["status"], "To do")
        self.start(); self.send(self.finish("A"), key="phone-aaaa-bbbb"); self.assertEqual(self.get("A")["status"], "To do")
        self.send(self.finish("A"), key="phone-aaaa-cccc"); self.p.undo({"key": "phone-aaaa-cccc"}); self.assertEqual(self.get("A")["status"], "To do")

    def test_an_undo_whose_answer_got_lost(self):
        self.make("A"); self.send(self.finish("A"), key="phone-aaaa-dddd")
        for _ in range(3): self.assertEqual(self.p.undo({"key": "phone-aaaa-dddd"}), {})
        self.send(self.finish("A"), key="phone-aaaa-dddd"); self.assertEqual(self.get("A")["status"], "To do")
        self.start(); self.assertEqual(self.p.undo({"key": "phone-aaaa-dddd"}), {}); self.assertEqual(self.get("A")["status"], "To do")

    def test_accept_all_when_one_of_them_changed_on_the_mac(self):
        for t in "ABCD": self.make(t, day=DAY())
        self.mac("B", time="09:00", accepted="yes")
        ops = [self.update(t, {"time": ""}, time=f"1{n}:00", accepted="yes") for n, t in enumerate("ABCD")]
        for _ in range(2): self.assertEqual(self.send(*ops, key="phone-aaaa-eeee")["left"], "“B” changed on the Mac first, so that one was left out. The rest is saved.")
        self.assertEqual([self.get(t)["time"] for t in "ABCD"], ["10:00", "09:00", "12:00", "13:00"])
        self.assertIn("3 of the 4 changed on the Mac first", self.send(*[self.update(t, {"time": "" if t != "A" else "10:00"}, time="20:00", accepted="yes") for t in "ABCD"])["left"])
        self.assertEqual(self.get("A")["time"], "20:00")
        self.assertIn("so the change from your phone was left out", self.refused(*ops))
        self.assertNotIn("left", self.send(self.update("A", {"time": "20:00"}, time="21:00"), self.update("B", {"time": "09:00"}, time="08:00")))


class Full(Away):
    """Days with too much in them, and deadlines."""
    def load(self, day, room=FULL): return sum(i["minutes"] or 30 for i in self.v.items() if i["day"] == day and not i["due"] == day)

    def test_hundreds_of_tasks_that_were_missed(self):
        for n in range(260): self.make(f"T{n:03}", day=DAY(-1 - n % 40), minutes=60)
        self.assertEqual(self.tidy(), 260); items = self.v.items(); self.assertEqual(len(items), 260)
        for n in range(4): self.assertLessEqual(self.load(DAY(n)), FULL)
        self.assertEqual({i["day"] for i in items} - {DAY(n) for n in range(4)}, {""}); token = self.o.token; self.assertEqual(self.tidy(), 0)
        self.v.take_back(token); self.assertEqual(sum(i["day"] < DAY() and i["day"] != "" for i in self.v.items()), 260)

    def test_deadlines_come_first_and_are_never_passed(self):
        r = random.Random(3)
        for n in range(80): self.make(f"T{n:02}", day=DAY(r.randrange(-3, 4)), due=r.choice(["", DAY(r.randrange(0, 6))]), minutes=r.choice([30, 60, 120, 400]))
        before = {i["id"]: i for i in self.v.items()}; self.tidy()
        for i in self.v.items():
            due = before[i["id"]]["due"]; self.assertEqual(i["due"], due)
            if due and before[i["id"]]["day"] <= due: self.assertTrue(i["day"] and i["day"] <= due or not i["day"] and due > DAY(3), (before[i["id"]]["day"], i["day"], due))  # one that's due later may wait without a day

    def test_what_was_agreed_stays(self):
        self.make("Set", day=DAY(), time="23:00", accepted="yes", minutes=240); self.make("Late", day=DAY(1), time="23:30", minutes=120)
        for n in range(20): self.make(f"T{n}", day=DAY(), minutes=90)
        self.tidy(); self.assertEqual([(self.get(t)["day"], self.get(t)["time"]) for t in ("Set", "Late")], [(DAY(), "23:00"), (DAY(1), "23:30")])

    def test_one_note_that_will_not_save_does_not_stop_the_rest(self):
        for t in "ABC": self.make(t, day=DAY(-1))
        real = self.v.update
        def update(op, source=None):
            if op["id"] == "plan/B.md": raise OSError(5, "Input/output error")
            return real(op, source)
        self.v.update = update; self.assertEqual(self.tidy(), 2); self.assertEqual([self.get(t)["day"] for t in "ABC"], [DAY(), DAY(-1), DAY()])

    def test_odd_events_do_not_stop_it(self):
        (self.data / "calendar.json").write_text(json.dumps({"calendars": [{"id": "H", "title": "me"}], "events": [{}, {"start": "x"}, {"allDay": False, "free": False, "declined": False, "calendar": "H", "start": "never", "end": None}]}))
        self.make("A", day=DAY(-1)); self.assertEqual(self.tidy(), 1)


if __name__ == "__main__": unittest.main()
