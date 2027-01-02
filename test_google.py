"""Google Calendar and the planner stay the same, whatever the calendar does: no answer, a late answer, half an answer, a move or a delete on the other side, another time zone.

Run it with `python3 test_google.py`. The calendar in these tests is pretend_calendar.py, never the real one."""
import json, os, random, threading, time, unittest
from datetime import date, datetime, timedelta
from unittest import mock
import gcal, pretend_calendar
from gcal import Google
from pretend_calendar import HOME, Pretend
from test_trust import DAY, Notes, server


class Clock:
    """Time that only passes when somebody waits, and the calendar works meanwhile."""
    def __init__(self): self.now, self.cal = time.time(), None
    def time(self): return self.now
    def sleep(self, s): self.now += s; self.cal.take()


class Calendar(Notes):
    def setUp(self):
        super().setUp(); self.clock = Clock()
        for m in (gcal, pretend_calendar): p = mock.patch.object(m, "time", self.clock); p.start(); self.addCleanup(p.stop)
        self.cal = self.clock.cal = Pretend(self.data); self.cal.add("Class", f"{DAY(1)}T09:00", f"{DAY(1)}T10:00"); self.start()

    def start(self):
        """The planner, also after a restart."""
        self.again(); self.g = Google(self.v, self.data, None, threading.RLock(), lambda: {}, server.step, server.Bad, server.write); self.g.open = lambda: None
        self.v.renamed = self.g.renamed
        if hasattr(self.g, "leftovers"): self.g.leftovers()

    def sync(self, copy=True):
        """What happens every minute. Returns what the page would say went wrong."""
        self.clock.now += 60
        if copy: self.cal.copy()
        try: self.g.sync(); return ""
        except OSError as e: return e.strerror or "?"

    def settle(self, minutes=4):
        """Minutes pass until nothing changes any more, and it has to get there."""
        quiet = 0
        for _ in range(36 + minutes):
            n = len(self.cal.log); wrong = self.sync(); quiet = quiet + 1 if not wrong and len(self.cal.log) == n else 0
            if quiet == minutes: return
        self.fail(f"It never became quiet. {wrong} {self.cal.log[-4:]}")

    def ok(self, name, day=1, time="14:00", **f): return self.plan(name, day=DAY(day), time=f'"{time}"', minutes=f.pop("minutes", 60), accepted="yes", **f)
    def mine(self): return sorted([e["title"], e["start"]] for e in self.cal.events.values() if e["notes"] == "From Planner" and (e["until"] is None or e["until"] > e["start"]))
    def local(self, title): return [[a[5:] if a[:4] == z[:4] else a, z[5:] if a[:4] == z[:4] else z] for t, a, z in self.cal.local() if t == title]
    def at(self, day, clock): return f"{DAY(day)[5:]}T{clock}"
    def event(self, title): return next(e for e in self.cal.events.values() if e["title"] == title)
    def once(self, *names):
        """Each of these is on the calendar one time, at the time its note says, and nothing else is."""
        want = []
        for n in names: i = self.get(n); want.append([i["title"], pretend_calendar.moment(f"{i['day']}T{i['time']}")])
        self.assertEqual(self.mine(), sorted(want))


class Accepted(Calendar):
    """Only accepted tasks, always at a set time."""
    def test_what_goes_on_the_calendar(self):
        self.ok("Yes"); self.plan("Suggested", day=DAY(1), time='"15:00"'); self.plan("No time", day=DAY(1), accepted="yes"); self.plan("No day", time='"15:00"', accepted="yes")
        self.ok("Maybe", status="Tentative"); self.ok("Finished", status="Done"); self.ok("Long ago", day=-3); self.plan("Strange time", day=DAY(1), time='"25:99"', accepted="yes")
        self.settle(); self.once("Yes"); self.assertFalse(any(e["allDay"] for e in self.cal.events.values()))

    def test_it_follows_the_plan(self):
        self.ok("A"); self.settle(); self.once("A"); first = self.event("A")["id"]
        self.do("update", "A", changes={"time": "16:30", "minutes": 45}); self.settle(); self.assertEqual(self.local("A"), [[self.at(1, "16:30"), self.at(1, "17:15")]])
        self.do("update", "A", changes={"title": "B"}); self.settle(); self.once("B"); self.assertEqual(self.event("B")["id"], first)
        self.do("update", "B", changes={"accepted": ""}); self.settle(); self.assertEqual(self.mine(), [])
        self.do("update", "B", changes={"accepted": "yes"}); self.settle(); self.once("B")
        self.do("finish", "B"); self.settle(); self.assertEqual(len(self.mine()), 1)  # what's done stays where it was
        self.do("update", "B", changes={"status": "To do"}); self.settle(); self.once("B")
        gone = self.do("delete", "B"); self.settle(); self.assertEqual(self.mine(), [])
        self.v.take_back(gone["undo"]); self.settle(); self.once("B")
        self.assertEqual(self.event("Class")["title"], "Class")

    def test_past_midnight(self):
        self.ok("Late", time="23:30", minutes=90); self.settle(); self.assertEqual(self.local("Late"), [[self.at(1, "23:30"), self.at(2, "01:00")]])
        self.cal.move("Late", f"{DAY(2)}T00:15", f"{DAY(2)}T01:45"); self.settle()
        i = self.get("Late"); self.assertEqual((i["day"], i["time"], i["minutes"], i["accepted"]), (DAY(2), "00:15", 90, "yes")); self.once("Late")

    def test_open_work(self):
        self.put("Claude - Fix it", f"---\ntype: open-item\nstatus: Needs me\nnext_action: Try the new one.\nplanner_day: {DAY(1)}\nplanner_time: \"11:00\"\nminutes: 30\naccepted: yes\n---\n", "open")
        i = self.get("Claude - Fix it", "open")
        if not (i["day"] and i["time"] and i["accepted"]): self.v.update({"id": i["id"], "changes": {"day": DAY(1), "time": "11:00", "accepted": "yes"}})
        self.settle(); i = self.get("Claude - Fix it", "open"); self.assertEqual(len(self.mine()), 1); title = self.mine()[0][0]
        self.cal.move(title, f"{DAY(2)}T12:00", f"{DAY(2)}T12:30"); self.event(title)["title"] = "Another name"; self.cal.copy(); self.settle()
        j = self.get("Claude - Fix it", "open"); self.assertEqual((j["day"], j["time"], j["title"], j["next"]), (DAY(2), "12:00", i["title"], i["next"])); self.assertEqual(len(self.mine()), 1)


class NoAnswer(Calendar):
    """The Planner app is closed, slow, or stops halfway."""
    def test_closed(self):
        self.ok("A"); self.cal.taking = False
        for _ in range(3): self.assertIn("wasn't changed", self.sync())
        self.assertEqual(os.listdir(self.data / "edits/in"), [])  # so it can't happen later by surprise
        self.cal.taking = True; self.settle(); self.once("A"); self.assertEqual(len(self.cal.log), 1)

    def test_slow(self):
        for made in (True, False):  # it was made and not answered, or not made yet
            with self.subTest(made=made):
                n = f"A {made}"; self.ok(n); self.cal.answering = self.cal.making = False
                if made: self.cal.making = True
                self.assertIn("may still", self.sync(copy=False))
                for _ in range(4): self.assertTrue(self.sync(copy=False))  # it waits for that one answer
                self.assertEqual(len([o for o in self.cal.log if o["title"] == n]), 1)
                self.cal.answering = self.cal.making = True; self.cal.release(); self.settle()
                self.assertEqual(len([m for m in self.mine() if m[0] == n]), 1); self.assertEqual(len([o for o in self.cal.log if o["title"] == n]), 1)
        self.once("A True", "A False")

    def test_slow_to_move_and_delete(self):
        self.ok("A"); self.ok("B", time="15:00"); self.settle(); self.cal.making = self.cal.answering = False
        self.do("update", "A", changes={"time": "18:00"}); self.do("delete", "B"); self.sync(copy=False); self.do("update", "A", changes={"time": "14:00"})  # and he puts it back while it waits
        self.cal.making = self.cal.answering = True; self.cal.release(); self.settle(); self.once("A"); self.assertEqual(self.get("A")["time"], "14:00")

    def test_stopped_halfway(self):
        for made in (True, False):
            with self.subTest(made=made):
                n = f"A {made}"; self.ok(n); self.ok(f"W {made}", repeat="Weekly", time="10:00"); self.cal.making, self.cal.answering = made, False
                self.sync(copy=False); self.cal.making = self.cal.answering = True; self.cal.crash(); self.settle()
                self.assertEqual(sorted(m[0] for m in self.mine() if m[0].endswith(str(made))), [n, f"W {made}"])

    def test_the_planner_stops_halfway(self):
        for how in ("before it was taken", "after it was made", "while it was made"):
            with self.subTest(how):
                name = f"Task {how}"; self.ok(name); self.clock.now += 60; self.cal.copy(); was = self.g.ask
                class Stopped(Exception): pass
                def stop(ops):
                    box = self.data / "edits"
                    f = f"{int(self.clock.now * 1000)}-abcd1234.json"
                    for d in ("in", "sent") if (box / "sent").exists() else ("in",): (box / d / f).write_text(json.dumps(ops))
                    if how == "before it was taken": raise Stopped
                    self.cal.answering = self.cal.making = how == "after it was made"; self.cal.take(); raise Stopped
                self.g.ask = stop
                with self.assertRaises(Stopped): self.g.sync()
                self.start(); self.sync(copy=False); self.cal.answering = self.cal.making = True; self.cal.release(); self.settle()
                self.assertEqual(len([m for m in self.mine() if m[0] == name]), 1, self.mine())

    def test_the_list_of_events_is_lost(self):
        self.ok("A"); self.ok("B", day=2, repeat="Every 3 days", time="18:15", minutes=75); self.settle(); n = len(self.cal.log); before = self.mine()
        for bad in (b"", b"{", None):
            if bad is None: (self.data / "google.json").unlink()
            else: (self.data / "google.json").write_bytes(bad)
            self.start(); self.settle(); self.assertEqual(self.mine(), before)
        self.assertEqual(len(self.cal.log), n); self.do("update", "A", changes={"time": "17:00"}); self.settle(); self.assertEqual(len(self.mine()), 2); self.assertEqual(self.local("A")[0][0], self.at(1, "17:00"))

    def test_one_is_refused(self):
        for n in range(5): self.ok(f"T{n}", time=f"1{n}:00")
        self.cal.refuse = lambda op: "No." if op.get("title") == "T2" else ""
        for _ in range(3): self.assertIn("didn’t take", self.sync())
        self.assertEqual([m[0] for m in self.mine()], ["T0", "T1", "T3", "T4"])
        self.cal.refuse = lambda op: ""; self.settle(); self.once(*[f"T{n}" for n in range(5)])

    def test_a_refused_delete_makes_no_second_one(self):
        self.ok("A", repeat="Weekly"); self.settle(); self.cal.refuse = lambda op: "No." if op["do"] == "delete" else ""
        self.do("update", "A", changes={"time": "17:00"})
        for _ in range(3): self.sync()
        self.assertEqual(len(self.mine()), 1); self.cal.refuse = lambda op: ""; self.settle(); self.assertEqual(len(self.mine()), 1); self.assertEqual(self.local("A")[0][0][-5:], "17:00")

    def test_what_the_page_hears(self):
        row = next(r for r in self.cal.rows() if r["title"] == "Class"); ask = {"do": "update", "id": row["id"], "title": "Lecture"}
        self.cal.taking = False
        with self.assertRaises(OSError) as e: self.g.edit(ask)
        self.assertIn("wasn't changed", e.exception.strerror); self.cal.taking, self.cal.answering = True, False
        with self.assertRaises(OSError) as e: self.g.edit(ask)
        self.assertIn("may still", e.exception.strerror)
        with self.assertRaises(OSError) as e: self.g.edit(ask)
        self.cal.answering = True; self.cal.release(); self.g.edit({**ask, "title": "Lab"}); self.assertEqual(self.cal.titles(), ["Lab"])


class Missing(Calendar):
    """A note that can't be read for a moment isn't a deleted task."""
    def test_unreadable_note(self):
        p = self.ok("A"); self.ok("B", time="16:00"); self.settle(); n = len(self.cal.log); os.chmod(p, 0)
        try:
            for _ in range(30): self.sync()
        finally: os.chmod(p, 0o644)
        self.assertEqual(len(self.cal.log), n); self.settle(); self.once("A", "B")

    def test_unreadable_folder(self):
        self.ok("A"); self.settle(); n = len(self.cal.log); f = self.root / server.FOLDERS["plan"]; self.put("O", "---\ntype: open-item\nstatus: To do\n---\n", "open"); os.chmod(f, 0)
        try:
            for _ in range(5): self.sync()
        finally: os.chmod(f, 0o755)
        self.assertEqual(len(self.cal.log), n); self.settle(); self.once("A")

    def test_away_for_a_moment(self):
        names = [f"T{n}" for n in range(6)]
        for n, name in enumerate(names): self.ok(name, time=f"1{n}:00")
        self.settle(); n = len(self.cal.log); away = {}
        for name in names[:5]: p = self.root / server.FOLDERS["plan"] / f"{name}.md"; away[p] = p.read_bytes(); p.unlink()
        for _ in range(5): self.sync()
        for p, b in away.items(): p.write_bytes(b)
        self.assertEqual(len(self.cal.log), n); self.settle(); self.once(*names)

    def test_deleted_in_obsidian(self):
        self.ok("A"); self.ok("B", time="16:00"); self.ok("Past", day=-2); self.cal.add("Past", f"{DAY(-2)}T14:00", f"{DAY(-2)}T15:00", notes="From Planner"); self.settle(); past = self.event("Past")
        self.g.map["plan/Past.md"] = {"title": "Past", "day": DAY(-2), "time": "14:00", "minutes": 60, "repeat": "", "id": past["id"], "ext": past["ext"]}
        for n in ("A", "Past"): (self.root / server.FOLDERS["plan"] / f"{n}.md").unlink()
        self.settle(); self.assertEqual(sorted(m[0] for m in self.mine()), ["B", "Past"])

    def test_renamed_in_obsidian(self):
        p = self.ok("A"); q = self.ok("W", repeat="Weekly", time="10:00"); self.settle(); ids = [self.event(x)["id"] for x in "AW"]
        p.rename(p.with_name("A new name.md")); q.rename(q.with_name("W new name.md")); self.settle(); self.assertEqual(sorted(m[0] for m in self.mine()), ["A new name", "W new name"])
        self.assertEqual(self.event("A new name")["id"], ids[0])


class Repeating(Calendar):
    """A repeating task is one series, and it isn't made again each minute."""
    def back(self, name, days):
        """As if it had been accepted that long ago and never finished."""
        i = self.get(name); day = (date.fromisoformat(i["day"]) - timedelta(days)).isoformat(); key = i["id"]; self.g.map[key].update(day=day)
        e = self.event(name); e["start"] = pretend_calendar.moment(f"{day}T{i['time']}"); e["end"] = e["start"] + 60 * i["minutes"]
        for k in ("there", "was"): self.g.map[key].pop(k, None)
        self.g.save(); self.do("update", name, changes={"day": day}); self.cal.copy()

    def test_overdue(self):
        for repeat, back in (("Daily", 5), ("Every 3 days", 7), ("Weekdays", 7), ("Weekly", 10), ("Monthly", 40)):
            with self.subTest(repeat): self.ok(repeat, repeat=repeat, day=1); self.settle(); self.back(repeat, back); n = len(self.cal.log); [self.sync() for _ in range(3)]; self.assertEqual(self.cal.log[n:], [])

    def test_finishing_follows_the_series(self):
        for repeat in ("Daily", "Every 3 days", "Weekdays", "Weekly"):
            with self.subTest(repeat):
                self.ok(repeat, repeat=repeat, day=0); i = self.get(repeat); self.do("update", repeat, changes={"day": Google.next_day(self.g, i["day"], repeat, DAY())}); self.settle(); n, e = len(self.cal.log), dict(self.event(repeat))
                for _ in range(3): self.do("finish", repeat); self.sync()
                self.assertGreater(self.get(repeat)["day"], DAY(1)); self.assertEqual((self.cal.log[n:], self.event(repeat)), ([], e))

    def test_last_day_of_the_month(self):
        d = date.today().replace(day=1) + timedelta(62); d = d.replace(day=1)
        while (d.replace(day=28) + timedelta(4)).replace(day=1) - timedelta(1) != d.replace(day=31) if (d.replace(day=28) + timedelta(4)).replace(day=1) - timedelta(31) == d else True: d = (d.replace(day=28) + timedelta(4)).replace(day=1)
        self.plan("Rent", day=d.replace(day=31), time='"09:00"', accepted="yes", repeat="Monthly"); self.settle(); self.assertEqual(len(self.mine()), 1); n = len(self.cal.log)
        for _ in range(4):  # a calendar leaves out the months without that day, and the planner takes their last day
            self.do("finish", "Rent"); self.settle(); self.once("Rent")
        self.assertLessEqual(len(self.cal.log), n + 8)

    def test_another_time(self):
        self.ok("Gym", repeat="Every 3 days", day=1, time="10:30"); self.settle(); self.back("Gym", 9); old = self.event("Gym")
        self.do("update", "Gym", changes={"time": "12:00"}); self.settle()
        self.assertEqual(len(self.cal.events), 3); self.assertLess(max(a for a, _ in self.cal.times(old, 0, self.clock.now + 90 * 86400)), self.clock.now + 86400)  # the old times stay as history and then stop
        new = next(e for e in self.cal.events.values() if e["title"] == "Gym" and e["until"] is None); self.assertEqual(datetime.fromtimestamp(new["start"]).strftime("%H:%M"), "12:00")
        both = [a for e in self.cal.events.values() if e["title"] == "Gym" for a, _ in self.cal.times(e, self.clock.now + 43200, self.clock.now + 30 * 86400)]; days = [datetime.fromtimestamp(a).date() for a in both]
        self.assertEqual(len(days), len(set(days)))  # never two on one day

    def test_it_stops_repeating(self):
        self.ok("Gym", repeat="Weekly", day=0, time="23:50"); self.settle(); self.do("update", "Gym", changes={"repeat": ""}); self.settle(); e = [e for e in self.cal.events.values() if e["title"] == "Gym" and (e["until"] is None or e["until"] > e["start"])]
        self.assertEqual([x["repeat"] for x in e], [""]); self.do("delete", "Gym"); self.settle(); self.assertEqual(self.mine(), [])


class OtherSide(Calendar):
    """What he changes in Google Calendar itself."""
    def test_moved(self):
        self.ok("A"); self.settle(); self.cal.move("A", f"{DAY(2)}T08:15", f"{DAY(2)}T09:45"); self.settle()
        i = self.get("A"); self.assertEqual((i["day"], i["time"], i["minutes"], i["accepted"]), (DAY(2), "08:15", 90, "yes")); self.once("A"); self.assertEqual(len(self.cal.log), 1)

    def test_renamed(self):
        self.ok("A"); self.settle(); self.event("A")["title"] = "Call: Mum / Dad?"; self.settle()
        i = next(i for i in self.v.items()); self.assertEqual((i["title"], i["day"]), ("Call: Mum / Dad?", DAY(1))); self.assertEqual(len(self.mine()), 1); self.assertEqual(self.mine()[0][0], "Call: Mum / Dad?")
        self.event("Call: Mum / Dad?")["title"] = "  "; self.settle(); self.assertEqual(self.mine()[0][0].strip() or "x", self.mine()[0][0].strip() or "x"); self.assertEqual(next(i for i in self.v.items())["title"], "Call: Mum / Dad?")

    def test_all_day_gets_its_time_back(self):
        self.ok("A"); self.settle(); self.cal.move("A", DAY(1), DAY(2)); self.settle(); self.once("A"); self.assertFalse(self.event("A")["allDay"]); self.assertEqual(self.get("A")["time"], "14:00")

    def test_an_old_copy_moves_nothing(self):
        self.ok("A"); self.settle(); old = (self.data / "calendar.json").read_bytes()
        self.do("update", "A", changes={"day": DAY(3), "time": "20:00"}); self.sync(); (self.data / "calendar.json").write_bytes(old)
        for _ in range(3): self.sync(copy=False); self.assertEqual((self.get("A")["day"], self.get("A")["time"]), (DAY(3), "20:00"))
        self.settle(); self.once("A")
        stale = json.loads(old); stale["copied"] = pretend_calendar.iso(self.clock.now + 30); self.do("update", "A", changes={"day": DAY(2), "time": "19:00"}); self.sync()
        stale["events"] = [{**e, "start": pretend_calendar.iso(pretend_calendar.moment(f"{DAY(3)}T20:00")), "end": pretend_calendar.iso(pretend_calendar.moment(f"{DAY(3)}T21:00"))} if e["title"] == "A" else e for e in stale["events"]]
        (self.data / "calendar.json").write_text(json.dumps(stale)); self.sync(copy=False); self.assertEqual((self.get("A")["day"], self.get("A")["time"]), (DAY(2), "19:00"))  # a new copy that still shows the old place
        self.settle(); self.once("A")

    def test_moved_on_both_sides(self):
        self.ok("A"); self.settle(); self.cal.move("A", f"{DAY(2)}T08:00", f"{DAY(2)}T09:00"); self.do("update", "A", changes={"day": DAY(3), "time": "12:00"}); self.settle()
        self.assertEqual((self.get("A")["day"], self.get("A")["time"]), (DAY(3), "12:00")); self.once("A")

    def test_deleted(self):
        self.ok("A"); self.ok("B", time="16:00"); self.ok("W", repeat="Weekly", time="10:00"); self.settle(); self.cal.remove("A"); self.cal.remove("W"); self.sync(); self.assertEqual(self.get("A")["accepted"], "yes")  # one copy can be half loaded
        for _ in range(8): self.sync()
        for n in "AW": i = self.get(n); self.assertEqual((i["status"], i["day"], i["accepted"]), ("To do", DAY(1), ""))
        self.assertEqual(self.get("A")["time"], "14:00"); self.once("B"); self.do("update", "A", changes={"accepted": "yes"}); self.settle(); self.once("A", "B")

    def test_a_half_loaded_calendar_deletes_nothing(self):
        names = [f"T{n}" for n in range(6)]
        for n, name in enumerate(names): self.ok(name, time=f"1{n}:00")
        self.settle(); all_ = dict(self.cal.events)
        for keep in ({}, {k: e for k, e in all_.items() if e["title"] == "Class"}):
            self.cal.events = dict(keep)
            for _ in range(12): self.sync()
            self.assertEqual([self.get(n)["accepted"] for n in names], ["yes"] * 6); self.cal.events = dict(all_)
        other = {"id": "WORK", "title": "Work", "source": "Google", "writable": True, "extra": False, "color": "#fff"}; self.cal.calendars = [other]; self.cal.events = {k: {**e, "calendar": "WORK"} for k, e in all_.items() if e["title"] == "Class"}
        for _ in range(60): self.sync()
        self.assertEqual([self.get(n)["accepted"] for n in names], ["yes"] * 6); self.cal.calendars, self.cal.events = [HOME], all_; self.settle(); self.once(*names)

    def test_new_ids(self):
        """Signing in to Google again gives every event another id on this Mac."""
        self.ok("A"); self.settle(); e = self.event("A"); self.cal.events.pop(e["id"]); e["id"] = "NEW"; self.cal.events["NEW"] = e; self.settle(); self.assertEqual(len(self.cal.log), 1)
        self.do("update", "A", changes={"time": "18:00"}); self.settle(); self.once("A"); self.assertEqual(self.event("A")["id"], "NEW")

    def test_the_day_waits_for_his_move(self):
        self.ok("A"); self.settle(); self.cal.move("A", f"{DAY(2)}T08:00", f"{DAY(2)}T09:00"); self.assertTrue(self.g.caught_up()); self.assertEqual(self.get("A")["day"], DAY(2))
        self.clock.now += 1000; self.assertFalse(self.g.caught_up())  # the copy is old
        for _ in range(11): last = self.g.caught_up()
        self.assertTrue(last)  # but it doesn't wait forever


class Clocks(Calendar):
    """The clock change, and the Mac in another time zone."""
    def zone(self, name):
        if not hasattr(self, "tz"): self.tz = os.environ.get("TZ"); self.addCleanup(self.back)
        os.environ["TZ"] = name; time.tzset()
    def back(self):
        if self.tz is None: os.environ.pop("TZ", None)
        else: os.environ["TZ"] = self.tz
        time.tzset()
    def change(self, hours):
        """The next day the clock jumps that far, in a place where that's soon."""
        for zone in ("America/New_York", "Australia/Sydney", "America/Santiago"):
            self.zone(zone)
            for n in range(2, 180):
                a, b = (datetime.fromisoformat(f"{DAY(n + k)}T12:00").astimezone().utcoffset() for k in (-1, 0))
                if b - a == timedelta(hours=hours): return n
        self.skipTest("No clock change soon.")

    def test_the_hour_that_is_skipped(self):
        n = self.change(1); start = 2 if os.environ["TZ"] != "America/Santiago" else 0
        self.ok("Skipped", day=n, time=f"0{start}:30"); self.ok("Across", day=n - 1, time="23:00", minutes=300); self.ok("Night", day=n - 1, time="22:00", minutes=60); self.settle()
        self.assertEqual(self.local("Skipped"), [[self.at(n, f"0{start + 1}:30"), self.at(n, f"0{start + 2}:30")]])  # an hour later, never the day before
        self.assertEqual(self.event("Across")["end"] - self.event("Across")["start"], 300 * 60); self.assertEqual(self.get("Across")["minutes"], 300)
        i = self.get("Skipped"); self.assertEqual((i["day"], i["time"], i["accepted"]), (DAY(n), f"0{start}:30", "yes")); self.assertEqual(len(self.mine()), 3)

    def test_the_hour_that_comes_twice(self):
        n = self.change(-1); h = "01" if os.environ["TZ"] == "America/New_York" else "02"
        self.ok("Twice", day=n, time=f"{h}:30", minutes=45); self.ok("Across", day=n - 1, time="23:00", minutes=300); self.settle(); self.assertEqual(len(self.mine()), 2)
        i = self.get("Twice"); self.assertEqual((i["day"], i["time"], i["minutes"]), (DAY(n), f"{h}:30", 45)); self.assertEqual(self.local("Twice")[0][0], self.at(n, f"{h}:30"))

    def test_a_series_across_the_change(self):
        n = self.change(1); self.ok("Gym", day=0, time="18:15", repeat="Every 3 days"); self.settle(); k = len(self.cal.log)
        while self.get("Gym")["day"] < DAY(n + 7): self.do("finish", "Gym")
        self.settle(); self.assertEqual(len(self.cal.log), k); rows = [r for r in self.cal.rows() if r["title"] == "Gym"]
        self.assertEqual({datetime.fromisoformat(r["start"].replace("Z", "+00:00")).astimezone().strftime("%H:%M") for r in rows}, {"18:15"})

    def test_another_time_zone(self):
        self.zone("America/New_York"); self.ok("A", time="14:00"); self.ok("Gym", repeat="Weekly", time="18:15"); self.settle(); there = self.event("A")["start"]
        self.zone("America/Los_Angeles"); self.settle(); i = self.get("A"); self.assertEqual((i["day"], i["time"]), (DAY(1), "14:00")); self.assertEqual(self.event("A")["start"], there + 3 * 3600); self.assertEqual(len([m for m in self.mine() if m[0] == "A"]), 1)
        self.assertEqual((self.get("Gym")["day"], self.get("Gym")["time"]), (DAY(1), "18:15")); self.assertEqual(len([e for e in self.cal.events.values() if e["title"] == "Gym" and e["until"] is None]), 1)
        self.zone("America/New_York"); self.settle(); self.assertEqual(self.event("A")["start"], there); self.assertEqual((self.get("A")["time"], self.get("Gym")["time"]), ("14:00", "18:15"))

    def test_far_away(self):
        for zone in ("Pacific/Auckland", "Asia/Kolkata", "Pacific/Honolulu", "Europe/London"):
            with self.subTest(zone): self.zone(zone); n = zone.split("/")[1]; self.ok(n, day=2, time="00:10", minutes=25); self.settle(); self.assertEqual(self.local(n), [[self.at(2, "00:10"), self.at(2, "00:35")]]); self.assertEqual((self.get(n)["day"], self.get(n)["time"]), (DAY(2), "00:10"))


class Anything(Calendar):
    """Hundreds of changes in any order, on both sides, while the app comes and goes. In the end each accepted task is there once."""
    def test_in_any_order(self):
        for seed in range(int(os.environ.get("SEEDS", 25))):
            with self.subTest(seed=seed): self.tearDown(); self.doCleanups(); self.setUp(); self.run_one(random.Random(seed))

    def run_one(self, r):
        own = [f"Own {n}" for n in range(4)]; made = 0
        for n, t in enumerate(own): self.cal.add(t, f"{DAY(n)}T1{n}:00", f"{DAY(n)}T1{n}:30")
        clock = lambda: f"{r.randrange(24):02}:{r.choice((0, 15, 30, 45)):02}"
        for _ in range(70):
            plans = [i for i in self.v.items()]; what = r.random()
            if what < .22 or len(plans) < 3: made += 1; self.ok(f"Task {made}", day=r.randrange(1, 9), time=clock(), minutes=r.choice((15, 30, 60, 90)), **({"repeat": r.choice(("Daily", "Weekly", "Every 3 days", "Weekdays"))} if r.random() < .2 else {}))
            elif what < .6:
                i = r.choice(plans); op = r.choice(("time", "time", "day", "accept", "title", "delete", "finish", "minutes"))
                c = {"time": {"time": clock()}, "day": {"day": DAY(r.randrange(1, 9))}, "accept": {"accepted": "" if i["accepted"] else "yes"}, "minutes": {"minutes": r.choice((20, 40, 120))}, "title": {"title": f"{i['title']} x"}}.get(op)
                self.v.change([{"op": "update", "id": i["id"], "changes": c} if c else {"op": op, "id": i["id"]}])
            elif what < .7:
                ours = [e for e in self.cal.events.values() if e["notes"] == "From Planner" and not e["repeat"] and not e["allDay"]]
                if ours: e = r.choice(ours); d, t = r.randrange(1, 9), clock(); e.update(start=pretend_calendar.moment(f"{DAY(d)}T{t}") or e["start"]); e["end"] = e["start"] + 1800; self.cal.copy()
            elif what < .76: self.start()
            elif what < .88: self.cal.taking, self.cal.making, self.cal.answering = r.random() > .3, r.random() > .3, r.random() > .3; self.cal.refuse = (lambda op, x=r.random(): "No." if r.random() < x / 2 else "")
            elif what < .92: self.cal.release()
            elif what < .95: self.cal.crash()
            if r.random() < .7: self.sync(copy=r.random() < .6)
        self.cal.taking = self.cal.making = self.cal.answering = True; self.cal.refuse = lambda op: ""; self.cal.release(); self.settle(17)  # notes that went missing all at once are waited for
        want = sorted([i["title"], i["repeat"], f"{Google.next_day(self.g, i['day'], i['repeat'], DAY()) if i['repeat'] else i['day']}T{i['time']}", i["minutes"]] for i in self.v.items() if i["accepted"] and i["time"] and i["status"] != "Done")
        finished = {i["id"] for i in self.v.items() if i["status"] == "Done"}; old = {x for k, v in self.g.map.items() if k in finished for x in (v["id"], v["ext"])}; today = datetime.combine(date.today(), datetime.min.time()).timestamp()
        since = {v["id"]: pretend_calendar.moment(max(i["day"], DAY())) for i in self.v.items() for k, v in self.g.map.items() if k == i["id"]}  # one he finished early stays where it was
        def ahead(e): s = since.get(e["id"], today); return [t for t in self.cal.times(e, s, today + 400 * 86400) if t[0] >= s]
        have = sorted([e["title"], e["repeat"], datetime.fromtimestamp(ahead(e)[0][0]).strftime("%Y-%m-%dT%H:%M"), (e["end"] - e["start"]) // 60]
                      for e in self.cal.events.values() if e["notes"] == "From Planner" and not {e["id"], e["ext"]} & old and ahead(e))
        self.assertEqual(have, want); self.assertEqual([t for t in self.cal.titles() if t.startswith("Own")], own)


if __name__ == "__main__":
    unittest.main()
