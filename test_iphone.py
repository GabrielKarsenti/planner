"""The iPhone app's own code for keeping and sending changes, run on this Mac against a pretend planner behind a bad connection.

Run it with `python3 test_iphone.py`. It compiles that part of the app first, without its screens. `python3 test_iphone.py Torture 200` tries 200 random afternoons."""
import http.client, json, os, random, shutil, signal, socket, subprocess, sys, tempfile, threading, time, unittest
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace

ROUNDS, sys.argv[1:] = (int(sys.argv[2]), sys.argv[1:2]) if len(sys.argv) > 2 and sys.argv[2].isdigit() else (6, sys.argv[1:])
args, sys.argv = sys.argv, ["server.py"]
import server
from phone import WHO, Phone
sys.argv = args

HERE, ME = Path(__file__).resolve().parent, "test@example.com"
DAY = lambda n=0: (date.today() + timedelta(n)).isoformat()
BIN = None


def setUpModule():
    """Compiles the app's storage code with a small program around it."""
    global BIN
    if not shutil.which("swiftc"): raise unittest.SkipTest("This needs Xcode's compiler.")
    BIN = Path(tempfile.mkdtemp(dir="/tmp", prefix="planner-phone-"))
    app = HERE / "iPhone"
    for f in ("rules.js", "words.js"): shutil.copy(app / "App" / f, BIN)
    files = [app / "Both" / f"{n}.swift" for n in ("Shelf", "Mac", "Model", "Reminders", "Intents", "Example")] + [app / "App/Rules.swift", app / "Tests/phone.swift"]
    r = subprocess.run(["nice", "swiftc", "-D", "DEBUG", "-swift-version", "6", "-Onone", "-parse-as-library", *map(str, files), "-o", str(BIN / "phone")], capture_output=True, text=True)
    if r.returncode: raise AssertionError("The app's storage code doesn't compile:\n" + "\n".join(l for l in r.stderr.splitlines() if "error" in l)[:2000])


def tearDownModule():
    if BIN: shutil.rmtree(BIN, True)


class Line(ThreadingHTTPServer):
    """The way from the phone to the Mac. `how` says what happens to each request."""
    daemon_threads = True

    def __init__(self, door):
        self.door, self.how, self.seen = door, lambda path, body: "ok", []
        line = self

        class One(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            def log_message(self, *a): pass
            def cut(self): self.close_connection = True; self.connection.shutdown(socket.SHUT_RDWR)
            def go(self):
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0)); how = line.how(self.path, body); line.seen.append((self.path, body, how))
                if how == "asleep": return self.cut()
                if how == "silent": time.sleep(12); return self.cut()
                if how == "late": threading.Timer(0.7, line.forward, (self.command, self.path, body, self.headers)).start(); return self.cut()
                if how == "slow": time.sleep(0.4)
                code, head, data = (500, {}, b'{"error": "The planner had trouble saving that."}' if self.command == "POST" else b'{"error": "The Mac can\'t read your notes right now."}') if how == "trouble" else line.forward(self.command, self.path, body, self.headers)
                if how == "lost": return self.cut()
                if how == "slow answer": time.sleep(0.8)
                self.send_response(code)
                for k, v in head.items(): self.send_header(k, v)
                if code != 304: self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                if code != 304: self.wfile.write(data)
            do_GET = do_POST = go
        super().__init__(("127.0.0.1", 0), One)
        threading.Thread(target=self.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True).start()

    def handle_error(self, *a): pass  # a phone that was killed hangs up

    def forward(self, method, path, body, head):
        c = http.client.HTTPConnection("127.0.0.1", self.door.server_address[1], timeout=10)
        c.request(method, path, body or None, {k: head[k] for k in (WHO, "If-None-Match", "Content-Type") if head.get(k)})
        r = c.getresponse(); data = r.read(); c.close()
        return r.status, {k: r.headers[k] for k in ("ETag", "Planner-Made", "Content-Type") if r.headers.get(k)}, data


class Case(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir="/tmp"); self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "vault"; self.data = Path(self.tmp.name) / "data"; self.shelf = Path(self.tmp.name) / "shelf"
        for p in (self.data, self.shelf, *(self.root / f for f in server.FOLDERS.values())): p.mkdir(parents=True)
        (self.data / "phone.json").write_text(json.dumps({"owner": ME})); server.A = SimpleNamespace(data=self.data)
        self.door = None; self.wake(); self.line = Line(self.door)
        self.addCleanup(lambda: (self.line.shutdown(), self.line.server_close(), self.door.shutdown(), self.door.server_close()))

    def wake(self):
        """Starts the planner on the Mac, again when it ran before."""
        if self.door: self.door.shutdown(); self.door.server_close()
        self.v = server.Vault(self.root, self.data)
        def state(): return {"items": [{**i, "tab": "", "matters": 2} for i in self.v.items()], "colors": {}, "tabs": [], "names": {"courses": [], "projects": [], "students": []}, "settings": {"dayStart": 8, "dayEnd": 23, "calendars": {}}, "calendar": {"status": "ok", "calendars": [], "events": []}, "chats": {}}
        self.door = Phone(self.v, state, lambda: None, self.data, server.LOCK, server.load, server.write, server.Bad).start(0)
        if hasattr(self, "line"): self.line.door = self.door

    def connection(self, how): self.line.how = how if callable(how) else lambda path, body: how
    def sends(self, path="/phone/change"): return [json.loads(b) for p, b, _ in self.line.seen if p == path]
    def start(self, *steps):
        p = subprocess.Popen([str(BIN / "phone")], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                             env={"PATH": "/usr/bin:/bin", "HOME": os.environ["HOME"], "CFFIXED_USER_HOME": self.tmp.name, "PLANNER_SHELF": str(self.shelf), "PLANNER_TEST": f"http://localhost:{self.line.server_address[1]}"})
        p.stdin.write(json.dumps([[str(x) if not isinstance(x, dict) else json.dumps(x) for x in s] for s in steps]).encode()); p.stdin.close(); p.stdin = None
        return p
    def phone(self, *steps):
        """One run of the app: does these steps and gives back what each said."""
        p = self.start(*steps); out, err = p.communicate(timeout=90)
        self.assertEqual(p.returncode, 0, err.decode()[-1500:]); return json.loads(out)
    def rows(self): return {r["title"]: r for r in self.phone(["rows"])[0]["rows"]}
    def left(self): return self.phone(["waiting"])[0]["waiting"]
    def problems(self): return self.phone(["problems"])[0]["problems"]

    def make(self, title, **f): return self.v.change([{"op": "create", "fields": {"title": title, **f}}])["ids"][0]
    def get(self, title): return next((i for i in self.v.items() if i["title"] == title), None)
    def titles(self): return sorted(i["title"] for i in self.v.items())
    def mac(self, title, **c): self.v.change([{"op": "update", "id": self.get(title)["id"], "changes": c}])


class Sending(Case):
    def test_everything_works_when_the_mac_answers(self):
        self.make("Old", day=DAY()); out = self.phone(["refresh"], ["add", "New", {"day": DAY(1)}], ["finish", "Old"], ["set", "New", {"due": DAY(3), "minutes": 45}], ["waiting"], ["problems"])
        self.assertTrue(all(o["sent"] for o in out[1:4])); self.assertEqual((out[4]["waiting"], out[5]["problems"]), ([], []))
        self.assertEqual((self.get("Old")["status"], self.get("New")["day"], self.get("New")["due"], self.get("New")["minutes"]), ("Done", DAY(1), DAY(3), 45)); self.assertEqual(len(self.titles()), 2)

    def test_a_whole_afternoon_while_the_mac_sleeps(self):
        for t in "ABC": self.make(t, day=DAY())
        self.phone(["refresh"]); self.connection("asleep")
        self.phone(["add", "New"], ["finish", "A"]); self.phone(["set", "B", {"day": DAY(1)}], ["delete", "C"])
        rows = self.rows()  # it all shows on the phone at once
        self.assertEqual((rows["A"]["status"], rows["B"]["day"], "C" in rows, rows["New"]["waiting"]), ("Done", DAY(1), False, True)); self.assertEqual(len(self.left()), 4)
        self.assertEqual(self.titles(), ["A", "B", "C"]); self.connection("ok"); self.phone(["refresh"])
        self.assertEqual(self.left(), []); self.assertEqual(self.titles(), ["A", "B", "New"]); self.assertEqual((self.get("A")["status"], self.get("B")["day"]), ("Done", DAY(1)))
        self.assertEqual({t: r["id"] for t, r in self.rows().items()}, {i["title"]: i["id"] for i in self.v.items()}); self.assertEqual(self.problems(), [])

    def test_changing_a_task_the_mac_has_not_got_yet(self):
        self.phone(["refresh"]); self.connection("asleep")
        self.phone(["add", "A"], ["set", "A", {"day": DAY(2), "minutes": 20}], ["add", "B", {"day": DAY()}], ["finish", "B"], ["add", "C"], ["delete", "C"], ["add", "D", {"day": DAY()}], ["set", "D", {"title": "E"}])
        rows = self.rows(); self.assertEqual((rows["A"]["day"], rows["B"]["status"], sorted(rows)), (DAY(2), "Done", ["A", "B", "E"]))
        self.connection("ok"); self.phone(["refresh"]); self.assertEqual((self.left(), self.problems()), ([], []))
        self.assertEqual(self.titles(), ["A", "B", "E"]); self.assertEqual((self.get("A")["day"], self.get("A")["minutes"], self.get("B")["status"]), (DAY(2), 20, "Done"))

    def test_an_answer_that_gets_lost(self):
        self.make("R", day=DAY(), repeat="Daily"); self.phone(["refresh"]); self.connection(lambda p, b: "lost" if "change" in p else "ok")
        out = self.phone(["add", "Milk"], ["finish", "R"]); self.assertFalse(out[0]["sent"] or out[1]["sent"]); self.assertEqual([w["tried"] for w in self.left()], [True, False])
        self.assertEqual(self.titles(), ["Milk", "R"]); self.phone(["refresh"]); self.phone(["refresh"]); self.connection("ok"); self.wake(); self.phone(["refresh"])
        self.assertEqual((self.left(), self.problems()), ([], [])); self.assertEqual(self.titles(), ["Milk", "R"]); self.assertEqual((self.get("R")["day"], len(self.get("R")["log"])), (DAY(1), 1))

    def test_the_mac_cannot_save_one_of_them(self):
        for t in "AB": self.make(t, day=DAY())
        self.phone(["refresh"]); self.connection(lambda p, b: "trouble" if b"A.md" in b else "ok")
        self.phone(["set", "A", {"minutes": 50}]); self.phone(["set", "A", {"day": DAY(1)}], ["finish", "B"], ["add", "C"])
        self.assertEqual(self.get("B")["status"], "Done"); self.assertIn("C", self.titles()); self.assertEqual(self.get("A")["day"], DAY())  # the others weren't held up, and A's two stay in order
        self.assertEqual([(w["tried"], w["stuck"]) for w in self.left()], [(True, True), (False, False)]); said = self.problems(); self.assertEqual(len(said), 1); self.assertIn("stays on your iPhone", said[0])
        self.phone(["refresh"]); self.assertEqual(self.problems(), [])  # said once
        self.connection("ok"); self.phone(["refresh"]); self.assertEqual((self.get("A")["day"], self.get("A")["minutes"], self.left()), (DAY(1), 50, []))

    def test_one_the_mac_turns_down(self):
        ids = {t: self.make(t, day=DAY()) for t in "ABC"}; self.phone(["refresh"]); self.v.change([{"op": "delete", "id": ids["A"]}]); self.mac("B", day=DAY(3)); self.connection("asleep")
        self.phone(["finish", "A"], ["set", "B", {"day": DAY(1)}], ["finish", "C"]); self.connection("ok"); self.phone(["refresh"])
        self.assertEqual((self.get("A"), self.get("B")["day"], self.get("C")["status"], self.left()), (None, DAY(3), "Done", [])); self.assertEqual(len(self.problems()), 2); self.assertEqual(self.problems(), [])
        self.assertEqual(self.rows()["B"]["day"], DAY(3))

    def test_notes_the_mac_cannot_read_are_told_once(self):
        self.make("A", day=DAY()); self.phone(["refresh"]); self.connection("trouble"); self.phone(["refresh"]); self.assertEqual(self.problems(), ["The Mac can't read your notes right now."]); self.phone(["refresh"], ["refresh"]); self.assertEqual(self.problems(), [])
        self.assertEqual(list(self.rows()), ["A"]); self.connection("ok"); self.phone(["refresh"]); self.connection("trouble"); self.phone(["refresh"]); self.assertEqual(len(self.problems()), 1)

    def test_a_new_day_or_two_later(self):
        """Something done on the phone on one day keeps that day, even when the Mac hears about it later."""
        self.make("A", day=DAY(-1)); self.phone(["refresh"]); self.connection("asleep"); self.phone(["finish", "A"])
        f = self.shelf / "out.json"; out = json.loads(f.read_text()); out[0]["at"] -= 86400; f.write_text(json.dumps(out)); self.connection("ok"); self.phone(["refresh"])
        self.assertEqual((self.get("A")["status"], self.get("A")["done"]), ("Done", DAY(-1)))

    def test_accepting_a_whole_day_when_one_changed_on_the_mac(self):
        for t in "ABC": self.make(t, day=DAY(1), minutes=30)
        self.phone(["refresh"]); self.mac("B", day=DAY(5)); out = self.phone(["accept", "A", "B", "C"], ["problems"])
        self.assertEqual([self.get(t)["accepted"] for t in "ABC"], ["yes", "", "yes"]); self.assertTrue(out[1]["problems"], out)
        self.assertTrue(self.get("A")["time"] and self.get("C")["time"]); self.assertEqual(self.get("B")["day"], DAY(5))


class Undo(Case):
    def test_one_that_never_went_out(self):
        self.phone(["refresh"]); self.connection("asleep"); out = self.phone(["add", "A"], ["sleep", 50], ["undo"]); self.assertTrue(out[2]["undone"])
        self.assertEqual(self.rows(), {}); self.connection("ok"); self.phone(["refresh"]); self.assertEqual((self.titles(), self.left()), ([], []))

    def test_one_that_went_out(self):
        self.make("A", day=DAY()); out = self.phone(["refresh"], ["finish", "A"], ["undo"], ["add", "B"], ["undo"]); self.assertTrue(out[2]["undone"] and out[4]["undone"])
        self.assertEqual((self.titles(), self.get("A")["status"], self.left()), (["A"], "To do", []))

    def test_one_whose_answer_got_lost(self):
        self.phone(["refresh"]); self.connection(lambda p, b: "lost" if "change" in p else "ok"); self.phone(["add", "A"], ["undo"]); self.assertEqual((self.titles(), self.left(), self.rows()), ([], [], {}))
        self.connection(lambda p, b: "late" if "change" in p else "ok"); self.phone(["add", "B"], ["undo"]); time.sleep(1.2)  # the change arrives after it was taken back
        self.assertEqual((self.titles(), self.left()), ([], []))

    def test_while_the_mac_sleeps(self):
        self.make("A", day=DAY()); key = self.phone(["refresh"], ["finish", "A"])[1]["key"]; self.connection("asleep")
        self.assertIn("isn't undone yet", self.phone(["undo", key])[0]["again"]); self.assertEqual(self.get("A")["status"], "Done")
        self.connection("ok"); self.assertTrue(self.phone(["undo", key])[0]["undone"]); self.assertTrue(self.phone(["undo", key])[0]["undone"]); self.assertEqual(self.get("A")["status"], "To do")

    def test_when_the_note_changed_since(self):
        self.make("A", day=DAY()); key = self.phone(["refresh"], ["set", "A", {"day": DAY(1)}])[1]["key"]; self.mac("A", minutes=90)
        self.assertIn("no", self.phone(["undo", key])[0]); self.assertEqual((self.get("A")["day"], self.get("A")["minutes"]), (DAY(1), 90))


class Storage(Case):
    def test_waiting_changes_that_cannot_be_read(self):
        self.phone(["refresh"]); self.connection("asleep"); self.phone(["add", "A"]); f = self.shelf / "out.json"; was = f.read_bytes(); f.chmod(0)
        self.assertIn("isn't saved", self.phone(["add", "B"])[0]["lost"]); self.connection("ok"); self.assertEqual(self.phone(["add", "C"])[0]["lost"], ""); self.assertEqual(self.titles(), ["C"])
        f.chmod(0o600); self.assertEqual(f.read_bytes(), was); self.phone(["refresh"]); self.assertEqual(self.titles(), ["A", "C"])

    def test_waiting_changes_that_are_damaged(self):
        self.phone(["refresh"]); self.connection("asleep"); self.phone(["add", "A"], ["add", "B"]); f = self.shelf / "out.json"; out = json.loads(f.read_text()); out[0]["ops"] = "?"; f.write_text(json.dumps(out))
        self.phone(["add", "C"]); self.assertTrue((self.shelf / "damaged.json").exists()); self.assertEqual(len(self.problems()), 1); self.connection("ok"); self.phone(["refresh"]); self.assertEqual(self.titles(), ["B", "C"])
        f.write_bytes(b"[{\"key\""); self.phone(["add", "D"]); self.assertEqual(len(self.problems()), 1); self.assertEqual(self.titles(), ["B", "C", "D"])

    def test_changes_kept_by_the_first_version_of_the_app(self):
        self.make("A", day=DAY()); self.phone(["refresh"]); at = time.time() - 978307200 - 86400
        (self.shelf / "out.json").write_text(json.dumps([{"key": "OLD-KEY-1234", "at": at, "ops": [{"op": "finish", "id": "plan/A.md"}]}, {"key": "OLD-KEY-5678", "at": at, "ops": [{"op": "create", "fields": {"title": "B"}}]}]))
        self.phone(["refresh"]); self.assertEqual((self.titles(), self.get("A")["done"], self.left()), (["A", "B"], DAY(-1), []))

    def test_no_room_on_the_phone(self):
        self.make("Z"); self.phone(["refresh"]); self.make("Y"); self.shelf.chmod(0o500)
        try: self.assertEqual(self.phone(["add", "A"])[0]["lost"], ""); self.assertEqual(self.titles(), ["A", "Y", "Z"]); self.connection("asleep"); self.assertIn("isn't saved", self.phone(["add", "B"])[0]["lost"])
        finally: self.shelf.chmod(0o700)
        self.connection("ok"); self.phone(["refresh"]); self.assertEqual(sorted(self.rows()), ["A", "Y", "Z"]); self.assertEqual(self.titles(), ["A", "Y", "Z"])

    def test_the_app_and_a_widget_at_once(self):
        self.phone(["refresh"]); runs = [self.start(*[["add", f"{who} {n}"] for n in range(8)]) for who in "ABC"]
        for p in runs: p.communicate(timeout=60)
        self.phone(["refresh"]); self.assertEqual(self.titles(), sorted(f"{who} {n}" for who in "ABC" for n in range(8))); self.assertEqual((self.left(), len(self.rows())), ([], 24))

    def test_an_older_answer_that_comes_last(self):
        self.phone(["refresh"]); self.connection(lambda p, b: "slow answer" if "state" in p else "ok"); slow = self.start(["refresh"]); time.sleep(0.45); self.connection("ok"); self.phone(["add", "A"]); slow.communicate(timeout=30)
        self.assertEqual(list(self.rows()), ["A"]); self.make("B"); self.phone(["refresh"]); self.assertEqual(sorted(self.rows()), ["A", "B"])

    def test_several_taps_without_waiting(self):
        self.make("A", day=DAY()); self.phone(["refresh"]); self.connection("slow")
        self.phone(["meanwhile", "set", "A", {"minutes": 15}], ["sleep", 30], *[["meanwhile", "add", f"T{n}"] for n in range(6)], ["sleep", 30], ["meanwhile", "set", "A", {"day": DAY(2)}], ["sleep", 30], ["meanwhile", "finish", "A"])
        self.assertEqual((self.left(), self.problems()), ([], [])); self.assertEqual(self.titles(), ["A"] + [f"T{n}" for n in range(6)]); self.assertEqual((self.get("A")["day"], self.get("A")["minutes"], self.get("A")["status"]), (DAY(2), 15, "Done"))
        keys = [b["key"] for b in self.sends()]; self.assertEqual(len(keys), len(set(keys)))  # each went out once


class Widget(Case):
    def test_the_check_in_a_widget(self):
        self.make("A", day=DAY(), time="00:05"); self.make("R", day=DAY(), time="00:05", repeat="Daily"); self.phone(["refresh"], ["draw"])
        self.phone(["widget", "A"], ["widget", "R", 2]); self.phone(["widget", "R"])  # tapped again before the widget was drawn anew
        self.assertEqual((self.get("A")["status"], self.get("R")["day"], len(self.get("R")["log"])), ("Done", DAY(1), 1)); self.assertEqual(self.left(), [])

    def test_while_the_mac_sleeps(self):
        self.make("A", day=DAY(), time="00:05"); self.phone(["refresh"], ["draw"]); self.connection("silent"); out = self.phone(["widget", "A"], ["look"])
        self.assertLess(out[0]["ms"] + out[1]["ms"], 5000); self.assertEqual(len(self.left()), 1); self.connection("ok"); self.phone(["refresh"]); self.assertEqual(self.get("A")["status"], "Done")

    def test_a_task_that_is_gone(self):
        i = self.make("A", day=DAY(), time="00:05"); self.phone(["refresh"], ["draw"]); self.v.change([{"op": "delete", "id": i}]); self.phone(["widget", "A"]); self.assertEqual(len(self.problems()), 1); self.assertEqual(self.left(), [])


class Reminding(Case):
    def test_the_buttons(self):
        for t in "ABC": self.make(t, day=DAY(), time="09:00", accepted="yes")
        self.phone(["refresh"], ["button", "done", "A"], ["button", "hour", "B"], ["button", "tomorrow", "C"])
        self.assertEqual(self.get("A")["status"], "Done"); b, c = self.get("B"), self.get("C"); soon = time.localtime(time.time() + 3600)
        self.assertEqual((b["day"], b["accepted"], c["day"], c["time"]), (time.strftime("%Y-%m-%d", soon), "yes", DAY(1), "09:00")); self.assertLessEqual(abs(int(b["time"][:2]) * 60 + int(b["time"][3:]) - soon.tm_hour * 60 - soon.tm_min), 5)

    def test_one_for_a_task_the_mac_has_not_got_yet(self):
        self.phone(["refresh"]); self.connection("asleep"); self.phone(["add", "A", {"day": DAY(1), "time": "15:00", "accepted": "yes"}])
        r = [r for r in self.phone(["reminders"])[0]["reminders"] if r["title"] == "A"]; self.assertEqual([x["kind"] for x in r], ["new"])
        self.connection("ok"); self.phone(["refresh"]); r = [r for r in self.phone(["reminders"])[0]["reminders"] if r["title"] == "A"]; self.assertEqual([(x["kind"], x["item"]) for x in r], [("start", "plan/A.md")])


class Torture(Case):
    """Random afternoons: taps, undo, a connection that fails in every way, the app and widgets at once, iOS stopping the app at any moment, and the planner starting again."""
    def test_random_afternoons(self):
        first = random.randrange(10 ** 6) if "SEED" not in os.environ else int(os.environ["SEED"])
        for n in range(ROUNDS):
            with self.subTest(seed=first + n): self.doCleanups(); self.setUp(); self.afternoon(random.Random(first + n))

    def afternoon(self, r):
        want, maybe, hidden, n = {}, set(), set(), 0  # what each task should look like in the end, and the ones that were being saved when the app was stopped
        for _ in range(6): n += 1; want[f"T{n}"] = {"status": "To do", "day": DAY(r.randrange(3)), "minutes": 30}; self.make(f"T{n}", day=want[f"T{n}"]["day"], minutes=30)
        self.phone(["refresh"])
        def step(mine):
            nonlocal n
            open_ = [t for t in mine if t in want and want[t]["status"] == "To do"]; kind = r.choice(["add", "add", "finish", "set", "set", "delete", "undone", "undone"])
            if kind == "add" or not open_:
                n += 1; t = f"T{n}"; want[t] = {"status": "To do", "day": DAY(r.randrange(4)), "minutes": r.choice([15, 30, 60])}; mine.append(t)
                return [["add", t, {"day": want[t]["day"], "minutes": want[t]["minutes"]}]], t
            t = r.choice(open_)
            if kind == "finish": want[t]["status"] = "Done"; return [["finish", t]], t
            if kind == "delete": del want[t]; return [["delete", t]], t
            if kind == "set":
                c = r.choice([{"day": DAY(r.randrange(6))}, {"minutes": r.choice([20, 40, 90])}]); want[t].update(c); return [["set", t, c]], t
            return [r.choice([["finish", t], ["delete", t], ["set", t, {"day": DAY(7)}]]), ["undo"]], t
        for _ in range(r.randint(4, 9)):
            odds = r.choice([["ok"], ["asleep"], ["ok", "lost"], ["ok", "asleep", "lost", "trouble", "late", "slow"], ["lost", "late", "trouble"]]); dice = random.Random(r.random()); self.connection(lambda p, b: dice.choice(odds))
            if r.random() < 0.2: self.wake()
            names = list(want); r.shuffle(names); runs = []
            for part in ([names] if r.random() < 0.6 else [names[::2], names[1::2]]):  # one app, or an app and a widget with different tasks
                steps, touched, before = [], [], json.loads(json.dumps(want))
                for _ in range(r.randint(1, 4)): s, t = step(part); steps += s; touched.append(t)
                runs.append((self.start(*steps), steps, touched, before))
            stop = r.random() < 0.25
            if stop: time.sleep(r.uniform(0.05, 0.5)); runs[0][0].send_signal(signal.SIGKILL)
            for k, (p, steps, touched, before) in enumerate(runs):
                out, err = p.communicate(timeout=90)
                if stop and k == 0 and p.returncode: maybe.update(touched); continue
                self.assertEqual(p.returncode, 0, err.decode()[-800:])
                outs = json.loads(out)
                for j, o in enumerate(outs):
                    if o.get("missing") and not set(touched) & maybe:  # fine only after a delete he took back, until the phone hears from the Mac again. The task has to be back at the end
                        t = steps[j][1]; self.assertTrue(t in hidden or ["delete", t] in steps[:j], (steps, outs)); hidden.add(t)
                        if steps[j + 1:j + 2] != [["undo"]]: maybe.add(t)
                    if steps[j] == ["undo"] and o.get("undone") and steps[j - 1][0] == "delete": hidden.add(steps[j - 1][1])
                    self.assertFalse(o.get("lost"), o)
                    if "no" in o or "again" in o: maybe.update(touched)  # he was told that it isn't undone
            if stop: time.sleep(0.8)
        time.sleep(0.8); self.connection("ok"); self.phone(["refresh"]); self.phone(["refresh"]); self.assertEqual(self.left(), [])
        real = {i["title"]: i for i in self.v.items()}; self.assertEqual(len(real), len(self.v.items()), "a task is there twice")
        show = lambda i: {k: i[k] for k in ("status", "day", "minutes")}
        self.assertEqual({t for t in hidden if t in want and t not in real}, set(), "a delete he took back went through")
        for t in set(want) | set(real):
            if t in maybe: continue
            self.assertEqual(show(real[t]) if t in real else None, want.get(t), t)
        self.assertEqual({t: (x["status"], x["day"], x["id"]) for t, x in self.rows().items() if x["status"] != "Done"}, {t: (x["status"], x["day"], x["id"]) for t, x in real.items() if x["status"] != "Done"})  # and the phone shows what the Mac has
        known = [p for p in self.problems() if "stays on your iPhone" not in p and "can't read your notes" not in p]; self.assertTrue(not known or maybe, known)


if __name__ == "__main__": unittest.main()
