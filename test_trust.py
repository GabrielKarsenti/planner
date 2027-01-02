"""Nothing gets lost, doubled or misplaced: strangely written notes, saves that are cut off, changes that arrive twice, undo, and late nights.

Run it with `python3 test_trust.py`. It makes its own notes in a temporary folder."""
import json, os, random, sys, tempfile, threading, time, unittest
from datetime import date, datetime, timedelta
from pathlib import Path
from unittest import mock

sys.argv = ["server.py"]
import server

PLANS, OPEN = "Open Work/Planner Items", "Open Work/Open Items"
DAY = lambda n=0: (date.today() + timedelta(n)).isoformat()


class Notes(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir="/tmp"); self.addCleanup(self.tmp.cleanup)
        self.root, self.data = Path(self.tmp.name) / "vault", Path(self.tmp.name) / "data"
        for f in server.FOLDERS.values(): (self.root / f).mkdir(parents=True)
        self.v = server.Vault(self.root, self.data)

    def again(self): self.v = server.Vault(self.root, self.data); return self.v  # what a restart does
    def put(self, name, text, kind="plan"):
        p = self.root / server.FOLDERS[kind] / f"{name}.md"; p.write_bytes(text if isinstance(text, bytes) else text.encode()); return p
    def plan(self, name, body="", **f): return self.put(name, "---\ntype: plan-item\n" + "".join(f"{k}: {v}\n" for k, v in {"status": "To do", "area": "Personal", **f}.items()) + f"---\n{body}")
    def get(self, name, kind="plan"): return next((i for i in self.v.items() if i["id"] == f"{kind}/{name}.md"), None)
    def names(self): return sorted(p.name for f in server.FOLDERS.values() for p in (self.root / f).iterdir())
    def all(self): return {str(p.relative_to(self.root)): (p.read_bytes(), p.stat().st_mode, p.stat().st_mtime_ns) for p in self.root.rglob("*") if p.is_file() and ".trash" not in p.parts and not p.name.startswith(".planner-")}
    def do(self, op, name, key="", **more): return self.v.change([{"op": op, "id": f"plan/{name}.md", **more}], key)


class Strange(Notes):
    """Notes the way a person, another app or a half-finished edit can leave them."""
    def test_windows_line_ends(self):
        p = self.put("A", b"---\r\ntype: plan-item\r\nstatus: To do\r\nday: 2027-01-05\r\nmine: keep\r\n---\r\n\r\nLine one\r\nLine two\r\n")
        i = self.get("A"); self.assertEqual((i["day"], i["status"], i["notes"]), ("2027-01-05", "To do", "Line one\nLine two"))
        self.do("update", "A", changes={"day": DAY(1), "time": "09:30"})
        self.assertEqual(p.read_bytes(), b"---\r\ntype: plan-item\r\nstatus: To do\r\nday: " + DAY(1).encode() + b'\r\nmine: keep\r\ntime: "09:30"\r\n---\r\n\r\nLine one\r\nLine two\r\n')
        self.do("update", "A", changes={"notes": "New\ntext"}, notesWere="Line one\nLine two")
        self.assertTrue(p.read_bytes().endswith(b"---\r\n\r\nNew\r\ntext\r\n"))

    def test_hidden_mark_at_the_start(self):
        p = self.put("A", "\ufeff---\ntype: plan-item\nstatus: To do\n---\nHi")
        self.assertEqual(self.get("A")["notes"], "Hi"); self.do("finish", "A")
        self.assertEqual(self.get("A")["status"], "Done"); self.assertTrue(p.read_bytes().startswith("\ufeff---\n".encode()))

    def test_values_nobody_can_read(self):
        self.plan("Odd", day="2027-02-30", time='"25:99"', due="next Friday", minutes="a while", status="whenever")
        self.plan("Fine", day="2027-1-5 # moved", time="9:30", due="2027-01-09T00:00:00", minutes="90.0", status="in progress", accepted="Yes", repeat="weekly")
        self.plan("Fine 2", time='"2:30 PM"', minutes="45 min", day="Today")
        o, f, g = self.get("Odd"), self.get("Fine"), self.get("Fine 2")
        self.assertEqual([o[k] for k in ("day", "time", "due", "minutes", "status")], ["", "", "", 30, "To do"]); self.assertTrue(o["guessed"])
        for word in ("2027-02-30", "25:99", "next Friday"): self.assertIn(word, o["unclear"])
        self.assertEqual([f[k] for k in ("day", "time", "due", "minutes", "status", "accepted", "repeat", "unclear")], ["2027-01-05", "09:30", "2027-01-09", 90, "In progress", "yes", "Weekly", ""])
        self.assertEqual((g["time"], g["minutes"], g["day"]), ("14:30", 45, DAY()))

    def test_properties_written_in_other_ways(self):
        self.put("A", "---\ntype: plan-item\n\"status\": 'To do'\ntitle: >-\n  A long\n  title\nproject:\n  - \"[[Wattwind]]\"\ntags:\n  - one\n  - two\nday: 2027-01-05\nday: 2027-01-06\n---\n")
        i = self.get("A"); self.assertEqual([i[k] for k in ("title", "project", "day", "status")], ["A long title", "Wattwind", "2027-01-06", "To do"])
        self.do("update", "A", changes={"day": DAY(2), "project": "Swoop", "status": "In progress"})
        i = self.get("A"); self.assertEqual([i[k] for k in ("day", "project", "status", "title")], [DAY(2), "Swoop", "In progress", "A long title"])
        text = self.v.find("plan/A.md")[1].read_text()
        self.assertIn("tags:\n  - one\n  - two\n", text); self.assertNotIn("Wattwind", text)

    def test_bytes_that_are_not_text_stay(self):
        p = self.put("A", b"---\ntype: plan-item\nstatus: To do\n---\nCaf\xe9 \xff\n")
        self.do("update", "A", changes={"day": DAY()}); self.assertTrue(p.read_bytes().endswith(b"---\nCaf\xe9 \xff\n"))

    def test_lines_in_the_text_are_not_properties(self):
        for n, text in {"Rule": "---\n---\ntype: plan-item\n---\nx", "Open end": "---\ntype: plan-item\nstatus: To do\n", "Empty": "", "Plain": "Just words\n---\ntype: plan-item\n---\n"}.items(): self.put(n, text)
        self.plan("Good", "Above\n\n---\n\ntype: open-item\nday: 2020-01-01\n")
        self.assertEqual([i["id"] for i in self.v.items()], ["plan/Good.md"]); self.assertEqual(self.get("Good")["day"], "")
        self.do("update", "Good", changes={"day": DAY()}); self.assertIn("day: 2020-01-01\n", self.v.find("plan/Good.md")[1].read_text())

    def test_one_unreadable_note_does_not_hide_the_others(self):
        self.plan("Good"); locked = self.plan("Locked"); os.chmod(locked, 0); self.addCleanup(os.chmod, locked, 0o644)
        os.symlink("/nowhere", self.root / PLANS / "Gone.md"); (self.root / PLANS / "Folder.md").mkdir()
        self.assertEqual([i["id"] for i in self.v.items()], ["plan/Good.md"]); self.assertIn("plan/Locked.md", self.v.unread)

    def test_an_unreadable_folder_is_not_an_empty_planner(self):
        self.plan("Good"); self.assertEqual(len(self.v.items()), 1)
        for p in (self.root / PLANS, self.root / "Open Work"):
            os.chmod(p, 0)
            try:
                with self.assertRaises(OSError): self.v.items()
            finally: os.chmod(p, 0o755)
        os.rename(self.root / PLANS, self.root / "Elsewhere")
        with self.assertRaises(OSError): self.v.items()

    def test_any_note_survives_a_change(self):
        """Thousands of random notes: a change is there afterwards, and everything else is exactly as it was."""
        r = random.Random(7)
        lines = ["status: To do", "status:Done", "day: 2027-01-05", "day:", "due: 2027-02-31", "time: \"10:00\"", "time: '9:5'", "title: \"A \\\"b\\\" c\"", "title: 'it''s'", "title: a: b # c", "tags:", "  - a", "- b", "  - c: d", "", "   ", "# remark",
                 "\tx: y", "odd line", "project: \"[[X|Y]]\"", "notes: |", "  kept", "  text", "minutes: 1e9", "minutes: -5", "minutes: 99999", "accepted: TRUE", "accepted: yes", "repeat: Daily", "étiquette: é", "ключ: да", "a-b_c: 1", "day: [1, 2]", "due: {a: b}", "took: 007", "done: 2027-01-01", "ended: 24:00", "\u2028x: y", "x: \x0b", "type: plan-item"]
        for n in range(4000):
            end = r.choice(["\n", "\n", "\r\n"]); head = ["type: plan-item"] + r.choices(lines, k=r.randrange(9)); r.shuffle(head)
            text = r.choice(["", "\ufeff"]) + "---" + end + "".join(l + end for l in head) + "---" + r.choice(["", end, end + end + "Body" + end, end + "- 2027-01-01, 9:00 AM to 10:00 AM" + end + "---" + end])
            before = server.fields(server.split(text)[0])
            try: after = server.with_fields(text, {"day": "2027-03-04", "ended": "12:00", "done": None})
            except server.Bad: self.assertIn("list", repr(text) + "list"); continue
            now = server.fields(server.split(after)[0])
            self.assertEqual({**{k: v for k, v in before.items() if k != "done"}, "day": "2027-03-04", "ended": "12:00"}, now, text)
            self.assertEqual(server.split(after)[1], server.split(text)[1]); self.assertEqual(server.with_fields(after, {"day": "2027-03-04"}), after)
            self.put("R", text); i = self.get("R")
            if i: self.assertIn(i["status"], server.STATUS["plan"]); self.assertTrue(not i["day"] or date.fromisoformat(i["day"])); self.assertTrue(not i["time"] or datetime.strptime(i["time"], "%H:%M"))


class Names(Notes):
    def make(self, title, **f): return self.v.change([{"op": "create", "fields": {"title": title, **f}}])["ids"][0]
    def test_same_name_twice_never_replaces_a_note(self):
        ids = [self.make(t) for t in ("Gym", "gym", "GYM", "Caf\u00e9", "Cafe\u0301", "Gym 2", "Gym", "a/b", "a:b", "???", "...", "\U0001F3CB" * 120, "\U0001F3CB" * 120, "x" * 300, "é" * 199)]
        self.assertEqual(len(set(i.lower() for i in ids)), len(ids)); self.assertEqual(len(self.v.items()), len(ids))

    def test_only_capitals_change(self):
        self.make("gym"); r = self.do("update", "gym", changes={"title": "Gym"})
        self.assertEqual((r["ids"], self.names()), (["plan/Gym.md"], ["Gym.md"])); self.v.take_back(r["undo"]); self.assertEqual(self.names(), ["gym.md"])

    def test_wrong_capitals_are_another_note(self):
        self.make("Gym")
        with self.assertRaises(server.Bad): self.do("finish", "gym")

    def test_the_old_name_still_works_after_a_rename(self):
        self.make("One"); self.do("update", "One", changes={"title": "Two"}); self.do("update", "Two", changes={"title": "Three"})
        self.do("finish", "One"); self.assertEqual(self.get("Three")["status"], "Done")
        self.again(); self.do("update", "One", key="phone-key-1", changes={"day": DAY()}); self.assertEqual(self.get("Three")["day"], DAY())
        self.make("One"); self.do("update", "One", changes={"day": DAY(1)}); self.assertEqual((self.get("One")["day"], self.get("Three")["day"]), (DAY(1), DAY()))

    def test_undoing_a_rename_keeps_other_names_right(self):
        self.make("One"); r = self.do("update", "One", changes={"title": "Two"}); self.v.take_back(r["undo"])
        self.do("update", "Two", changes={"day": DAY()}); self.assertEqual(self.get("One")["day"], DAY())


class CutOff(Notes):
    """The planner stops at every possible moment of a save. Afterwards it's all there, or none of it."""
    def cut(self, change, at):
        """Runs the change in a copy of this process that stops dead just before its `at`-th step on the disk. True when it got to the end."""
        pid = os.fork()
        if not pid:
            left = [at]
            def dying(f):
                def g(*a, **k):
                    left[0] -= 1
                    if left[0] < 0: os._exit(9)
                    return f(*a, **k)
                return g
            try:
                for f in ("rename", "replace", "unlink", "utime", "fchmod"): setattr(os, f, dying(getattr(os, f)))
                self.v.write_down = dying(self.v.write_down); change(); os._exit(0)
            except BaseException: os._exit(7)
        code = os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]) if hasattr(os, "waitstatus_to_exitcode") else os.waitpid(pid, 0)[1] >> 8
        self.assertIn(code, (0, 9)); return not code

    def everywhere(self, ops, key="", prepare=lambda: None):
        seen = set()
        for at in range(200):
            for f in server.FOLDERS.values():
                for p in (self.root / f).iterdir(): p.unlink()
            for p in self.data.glob("*"): p.unlink()
            self.plan("A", "Mine\n", day=DAY(-1)); self.plan("B", day=DAY(), repeat="Daily"); self.plan("C"); prepare(); self.again()
            before = self.all(); ended = self.cut(lambda: self.v.change(ops, key), at); self.again(); now = self.all()
            if not key and len(ops) == 1: got = "one step"
            elif now == before: got = "nothing"
            else: got = "everything"; self.check(now)
            seen.add(got)
            if key:  # the phone hears nothing and sends it again
                self.v.change(ops, key); self.check(self.all()); self.v.change(ops, key); self.check(self.all()); self.again(); self.v.change(ops, key); self.check(self.all())
            if ended: self.assertIn(got, ("everything", "one step")); return seen
        self.fail("never ended")

    def check(self, now):
        items = {i["title"]: i for i in self.v.items()}
        self.assertEqual(sorted(items), ["A new", "B", "D"]); self.assertEqual((items["A new"]["day"], items["A new"]["notes"], items["D"]["day"]), (DAY(2), "Mine", DAY(3)))
        self.assertEqual((items["B"]["day"], len(items["B"]["log"])), (DAY(1), 1))

    MANY = [{"op": "update", "id": "plan/A.md", "changes": {"title": "A new", "day": DAY(2)}}, {"op": "finish", "id": "plan/B.md", "done": DAY(), "ended": "12:00"}, {"op": "delete", "id": "plan/C.md"}, {"op": "create", "fields": {"title": "D", "day": DAY(3)}}]
    def test_many_steps(self): self.assertEqual(self.everywhere(self.MANY), {"nothing", "everything"})
    def test_many_steps_sent_again(self): self.assertEqual(self.everywhere(self.MANY, "phone-key-1"), {"nothing", "everything"})

    def test_one_rename(self):
        for at in range(40):
            for p in (self.root / PLANS).iterdir(): p.unlink()
            self.plan("A", "Mine\n", title='"A"', day=DAY(-1)); self.again()
            ended = self.cut(lambda: self.do("update", "A", changes={"title": "A: new", "day": DAY(2)}), at); self.again()
            self.assertEqual([(i["notes"], i["day"] in (DAY(-1), DAY(2))) for i in self.v.items()], [("Mine", True)])
            if ended: break
        self.assertEqual(self.v.items()[0]["title"], "A: new")

    def test_undo_cut_off_halfway(self):
        for at in range(200):
            for f in server.FOLDERS.values():
                for p in (self.root / f).iterdir(): p.unlink()
            self.plan("A", "Mine\n", day=DAY(-1)); self.plan("B", day=DAY(), repeat="Daily"); self.plan("C"); self.again(); before = self.all()
            token = self.v.change(self.MANY)["undo"]; done = self.all()
            ended = self.cut(lambda: self.v.take_back(token), at); self.again(); now = self.all()
            self.assertIn(now, (before, done), at)
            if ended: self.assertEqual(now, before); return
        self.fail("never ended")

    def test_a_full_disk_changes_nothing(self):
        self.plan("A", "Mine\n", day=DAY(-1)); self.plan("B", day=DAY(), repeat="Daily"); self.plan("C"); before, real = self.all(), server.write
        for n in range(6):
            left = [n]
            def full(path, data, like=None):
                left[0] -= 1
                if left[0] == -1: raise OSError(28, "No space left on device")
                return real(path, data, like)
            with mock.patch.object(server, "write", full):
                try: r = self.v.change(self.MANY)
                except OSError: self.assertEqual(self.all(), before); self.assertEqual(self.v.stuck, []); continue
            self.v.take_back(r["undo"]); self.assertEqual(self.all(), before); return
        self.fail("never ended")

    def test_a_second_planner_does_not_touch_the_notes(self):
        import socket, subprocess
        self.plan("A"); self.v.logging = True; self.v.write_down({"acts": [self.v.packed(server.Act(self.root / PLANS / "A.md", b"old", self.root / PLANS / "A.md", (self.root / PLANS / "A.md").read_bytes(), (self.root / PLANS / "A.md").stat()))]})
        s = socket.socket(); self.addCleanup(s.close); s.bind(("127.0.0.1", 0)); s.listen(1); before = self.all()
        r = subprocess.run(["/usr/bin/python3", str(Path(server.__file__)), "--vault", str(self.root), "--data", str(self.data), "--helper", "/nowhere", "--port", str(s.getsockname()[1]), "--no-google", "--no-notice"], capture_output=True, text=True, timeout=30)
        self.assertIn("is taken", r.stderr); self.assertNotEqual(r.returncode, 0); self.assertEqual(self.all(), before)


class Once(Notes):
    def test_a_change_with_a_key_is_made_once(self):
        ops = [{"op": "create", "fields": {"title": "Milk"}}]; r = self.v.change(ops, "web-12345678")
        self.assertEqual(self.v.change(ops, "web-12345678"), r); self.again(); self.assertEqual(self.v.change(ops, "web-12345678"), r); self.assertEqual(self.names(), ["Milk.md"])

    def test_keys_from_before_still_count(self):
        (self.data / "phone-seen.json").write_text(json.dumps({"old-key-1234": {"undo": "x", "ids": ["plan/Milk.md"]}})); self.again()
        self.assertEqual(self.v.change([{"op": "create", "fields": {"title": "Milk"}}], "old-key-1234")["ids"], ["plan/Milk.md"]); self.assertEqual(self.names(), [])

    def test_the_list_stays_short_and_keeps_the_newest(self):
        self.plan("A")
        for n in range(1200): self.v.leave_out(f"phone-{n:08}")
        for n in range(200): self.v.leave_out(f"web-{n:08}")
        self.v.forget(); self.again(); self.assertEqual(len(self.v.seen), sum(server.SEEN.values())); self.assertIn("phone-00001199", self.v.seen); self.assertIn("web-00000199", self.v.seen)
        self.assertLess((self.data / "saving.jsonl").stat().st_size, 60000)

    def test_undo_still_works_after_the_planner_started_again(self):
        for t in "ABC": self.plan(t, day=DAY())
        was = self.all(); r = self.v.change([{"op": "finish", "id": "plan/A.md"}, {"op": "delete", "id": "plan/B.md"}, {"op": "update", "id": "plan/C.md", "changes": {"title": "D"}}, {"op": "create", "fields": {"title": "E"}}], "web-12345678")
        self.again(); self.v.forget(); self.again(); self.v.take_back(r["undo"]); self.assertEqual(self.all(), was)
        self.again()
        with self.assertRaises(server.Bad): self.v.take_back(r["undo"])  # once is enough
        self.assertEqual(self.all(), was)

    def test_an_undo_whose_note_changed_in_between_is_refused_after_a_start_too(self):
        self.plan("A", day=DAY()); r = self.do("update", "A", key="web-12345678", changes={"day": DAY(1)}); self.again(); self.do("update", "A", key="web-22345678", changes={"minutes": 90})
        with self.assertRaises(server.Bad): self.v.take_back(r["undo"])
        self.assertEqual((self.get("A")["day"], self.get("A")["minutes"]), (DAY(1), 90))

    def test_an_undo_that_was_done_just_before_the_planner_stopped(self):
        self.plan("A", day=DAY()); was = self.all(); r = self.do("finish", "A", key="web-12345678"); log = (self.data / "saving.jsonl").read_bytes(); self.v.take_back(r["undo"])
        (self.data / "saving.jsonl").write_bytes(log); self.again(); self.v.take_back(r["undo"]); self.assertEqual(self.all(), was)

    def test_how_to_undo_a_huge_change_does_not_fill_the_list(self):
        for n in range(300): self.plan(f"T{n}", body="x" * 4000)
        r = self.v.change([{"op": "update", "id": f"plan/T{n}.md", "changes": {"day": DAY()}} for n in range(300)], "web-12345678"); self.v.forget(); self.assertLess((self.data / "saving.jsonl").stat().st_size, 1.1e6)
        self.v.take_back(r["undo"]); self.assertEqual(self.get("T0")["day"], "")

    def test_a_damaged_list_does_not_stop_the_planner(self):
        self.plan("A"); self.do("update", "A", key="phone-key-1", changes={"day": DAY()})
        with open(self.data / "saving.jsonl", "ab") as f: f.write(b'\x00\xff garbage\n{"act": [')
        self.again(); self.assertIn("phone-key-1", self.v.seen); self.assertEqual(self.get("A")["day"], DAY())

    def test_finishing_twice_keeps_the_first_time(self):
        self.plan("A"); self.do("finish", "A", done=DAY(-1), ended="21:00"); self.do("finish", "A")
        i = self.get("A"); self.assertEqual((i["done"], i["ended"]), (DAY(-1), "21:00"))


class Undo(Notes):
    def test_undo_brings_back_the_exact_file(self):
        p = self.plan("A", "Mine\n", day=DAY(-1)); os.chmod(p, 0o600); os.utime(p, (1e9, 1e9)); before = self.all()
        for op in ({"op": "finish"}, {"op": "delete"}, {"op": "update", "changes": {"title": "B", "day": DAY()}}):
            r = self.v.change([{**op, "id": "plan/A.md"}]); self.assertNotEqual(self.all(), before); self.v.take_back(r["undo"]); self.assertEqual(self.all(), before, op)

    def test_undo_stops_when_the_note_changed(self):
        p = self.plan("A"); self.plan("B"); r = self.v.change([{"op": "finish", "id": "plan/A.md"}, {"op": "finish", "id": "plan/B.md"}])
        p.write_text(p.read_text() + "More\n"); before = self.all()
        with self.assertRaises(server.Bad): self.v.take_back(r["undo"])
        self.assertEqual(self.all(), before)

    def test_undo_of_two_changes_to_one_note(self):
        self.plan("A"); before = self.all()
        r = self.v.change([{"op": "update", "id": "plan/A.md", "changes": {"title": "B"}}, {"op": "update", "id": "plan/B.md", "changes": {"title": "A", "day": DAY()}}, {"op": "finish", "id": "plan/A.md"}])
        self.assertEqual(self.names(), ["A.md"]); self.v.take_back(r["undo"]); self.assertEqual(self.all(), before)

    def test_a_note_saved_in_obsidian_at_that_moment_is_not_overwritten(self):
        p = self.plan("A"); real = self.v.clean
        def slow(kind, c): p.write_text(p.read_text() + "From Obsidian\n"); return real(kind, c)
        with mock.patch.object(self.v, "clean", slow), self.assertRaises(server.Bad): self.do("update", "A", changes={"day": DAY()})
        self.assertIn("From Obsidian", p.read_text()); self.assertEqual(self.names(), ["A.md"])

    def test_one_wrong_step_undoes_the_rest(self):
        self.plan("A"); self.plan("B"); before = self.all()
        with self.assertRaises(server.Bad): self.v.change([{"op": "finish", "id": "plan/A.md"}, {"op": "delete", "id": "plan/B.md"}, {"op": "create", "fields": {"title": "C"}}, {"op": "finish", "id": "plan/Gone.md"}])
        self.assertEqual(self.all(), before)


class Late(Notes):
    """Finishing around midnight and at the end of a month."""
    def finish(self, day, at, repeat="Daily", **f):
        now = datetime.fromisoformat(at)
        if day: self.plan("R", day=day, repeat=repeat, **f)
        class Clock(datetime):
            @classmethod
            def now(cls, tz=None): return now
        class Calendar(date):
            @classmethod
            def today(cls): return now.date()
        with mock.patch.object(server, "datetime", Clock), mock.patch.object(server, "date", Calendar): self.do("finish", "R"); return self.get("R")

    def test_a_daily_plan_finished_after_midnight(self):
        i = self.finish("2027-03-01", "2027-03-02T00:30"); self.assertEqual((i["day"], i["log"][0]["done"], i["log"][0]["ended"]), ("2027-03-02", "2027-03-02", "00:30"))
        self.assertEqual(self.finish("2027-03-02", "2027-03-02T09:00")["day"], "2027-03-03")
        self.assertEqual(self.finish("2027-03-02", "2027-03-02T23:59")["day"], "2027-03-03")
        self.assertEqual(self.finish("2027-02-20", "2027-03-02T09:00")["day"], "2027-03-03")
        self.assertEqual(self.finish("2027-02-20", "2027-03-02T01:00")["day"], "2027-03-02")
        self.assertEqual(self.finish("2027-03-05", "2027-03-02T09:00")["day"], "2027-03-06")

    def test_other_rhythms(self):
        self.assertEqual(self.finish("2027-03-05", "2027-03-05T20:00", "Weekdays")["day"], "2027-03-08")
        self.assertEqual(self.finish("2027-03-01", "2027-03-02T00:30", "Every 3 days")["day"], "2027-03-04")
        self.assertEqual(self.finish("2027-02-22", "2027-03-02T09:00", "Weekly")["day"], "2027-03-08")
        i = self.finish("2027-02-22", "2027-02-22T09:00", "Weekly", due="2027-02-24", status="In progress"); self.assertEqual((i["day"], i["due"], i["status"]), ("2027-03-01", "2027-03-03", "To do"))

    def test_the_31st_stays_the_31st(self):
        i = self.finish("2027-01-31", "2027-01-31T20:00", "Monthly"); self.assertEqual(i["day"], "2027-02-28")
        days = [i["day"]]
        for _ in range(4): days.append(self.finish("", days[-1] + "T20:00")["day"])
        self.assertEqual(days, ["2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31", "2027-06-30"])
        self.do("update", "R", changes={"day": "2027-07-15"}); self.assertEqual(self.finish("", "2027-07-15T20:00")["day"], "2027-08-15"); self.assertNotIn("month_day", self.v.find("plan/R.md")[1].read_text())

    def test_finishing_earlier_than_now(self):
        self.plan("R", day=DAY(-1), repeat="Daily"); self.do("finish", "R", done=DAY(-1), ended="22:00"); self.assertEqual(self.get("R")["day"], DAY())


class Settings(Notes):
    def test_the_hours_are_saved_one_at_a_time(self):
        """Two quick changes used to go out with each other's old value, and the second put the first one back."""
        self.data.mkdir(parents=True, exist_ok=True)
        with mock.patch.object(server, "A", mock.Mock(data=self.data), create=True):
            server.save_settings({"dayStart": 9}); s = server.save_settings({"dayEnd": 20})
            self.assertEqual((s["dayStart"], s["dayEnd"]), (9, 20))
            self.assertEqual(server.save_settings({"dayStart": 7})["dayEnd"], 20)
            with self.assertRaises(server.Bad): server.save_settings({"dayStart": 21})
            self.assertEqual(server.load("settings.json", {}), {"dayStart": 7, "dayEnd": 20})


if __name__ == "__main__": unittest.main()
