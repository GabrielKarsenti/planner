"""Run with: python3 test_phone.py. The iPhone's way in, in a pretend vault."""
import http.client, json, sys, tempfile, unittest
from datetime import date, timedelta
from pathlib import Path
from types import SimpleNamespace
sys.argv = ["server.py"]
import server
from phone import WHO, Phone, trimmed

ME = "me@example.com"
TODAY = date.today()


class Door(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory(dir="/tmp"); self.root = Path(self.dir.name)
        for k in server.FOLDERS.values(): (self.root / k).mkdir(parents=True)
        self.data = self.root / "data"; self.data.mkdir()
        server.A = SimpleNamespace(data=self.data)
        self.v, self.woke = server.Vault(self.root), 0
        (self.data / "phone.json").write_text(json.dumps({"owner": ME}))
        self.phone = self.make(); self.door = self.phone.start(0)

    def make(self):
        def wake(): self.woke += 1
        def state(): return {"items": [{**i, "tab": ""} for i in self.v.items()], "colors": {}, "tabs": [], "names": {}, "settings": {}, "calendar": {"status": "ok", "calendars": [], "events": []}, "chats": ["private"]}
        return Phone(self.v, state, wake, self.data, server.LOCK, server.load, server.write, server.Bad)

    def tearDown(self): self.door.shutdown(); self.door.server_close(); self.dir.cleanup()

    def ask(self, path, body=None, who=ME, **more):
        c = http.client.HTTPConnection("127.0.0.1", self.door.server_address[1], timeout=5)
        head = {**({WHO: who} if who else {}), **({"Content-Type": "application/json"} if body is not None else {}), **more}
        c.request("GET" if body is None else "POST", path, None if body is None else json.dumps(body), head)
        r = c.getresponse(); raw = r.read(); c.close()
        return r.status, json.loads(raw) if raw else None, r.headers

    def add(self, key="key-00001", **f): return self.ask("/phone/change", {"key": key, "ops": [{"op": "create", "fields": {"title": "Read", **f}}]})

    def test_only_the_owner_gets_in(self):
        self.assertEqual(self.ask("/phone/state")[0], 200)
        for who in (None, "", "someone@example.com"):
            self.assertEqual(self.ask("/phone/state", who=who)[:2], (403, {}))
            self.assertEqual(self.ask("/phone/change", {"key": "key-00001", "ops": []}, who=who)[0], 403)
        self.assertEqual(self.ask("/phone/state", Origin="https://example.com")[0], 403)

    def test_shut_without_an_owner(self):
        (self.data / "phone.json").unlink()
        self.assertIsNone(self.make().start(0))

    def test_the_rest_of_the_planner_is_out_of_reach(self):
        for path in ("/api/state", "/", "/index.html", "/phone/../server.py"): self.assertEqual(self.ask(path)[0], 404)
        for path in ("/api/change", "/api/open", "/api/send", "/api/settings"): self.assertEqual(self.ask(path, {})[0], 404)
        self.assertNotIn("chats", self.ask("/phone/state")[1])

    def test_an_unchanged_state_is_not_sent_again(self):
        tag = self.ask("/phone/state")[2]["ETag"]
        self.assertEqual(self.ask("/phone/state", **{"If-None-Match": tag})[0], 304)
        self.add()
        self.assertEqual(self.ask("/phone/state", **{"If-None-Match": tag})[0], 200)

    def test_a_change_sent_twice_is_saved_once(self):
        first, again = self.add(), self.add()
        self.assertEqual(first[0], 200); self.assertEqual(first[1], again[1])
        self.assertEqual(len(self.v.items()), 1); self.assertEqual(self.woke, 1)

    def test_a_repeating_task_finished_twice_moves_once(self):
        day = TODAY.isoformat(); i = self.add(day=day, repeat="Daily")[1]["ids"][0]
        done = {"op": "finish", "id": i, "was": {"day": day}}
        self.assertEqual(self.ask("/phone/change", {"key": "key-00002", "ops": [done]})[0], 200)
        code, r, _ = self.ask("/phone/change", {"key": "key-00003", "ops": [done]})
        self.assertEqual(code, 400); self.assertIn("changed on the Mac first", r["error"])
        self.assertEqual(self.v.items()[0]["day"], (TODAY + timedelta(1)).isoformat())

    def test_undo(self):
        token = self.add()[1]["undo"]
        self.assertEqual(self.ask("/phone/undo", {"token": token})[0], 200)
        self.assertEqual(self.v.items(), [])

    def test_a_removed_task_says_so(self):
        i = self.add()[1]["ids"][0]; (self.root / "Open Work/Planner Items/Read.md").unlink()
        code, r, _ = self.ask("/phone/change", {"key": "key-00004", "ops": [{"op": "update", "id": i, "changes": {"time": "09:00"}, "was": {"time": ""}}]})
        self.assertEqual(code, 400); self.assertIn("removed on the Mac", r["error"])

    def test_the_mac_draws_the_widgets_picture(self):
        self.add(day=TODAY.isoformat())
        prefs = {"starts": True, "lead": 0, "suggested": False, "brief": True, "briefAt": "08:00", "due": True, "dueAt": "19:00"}
        code, r, _ = self.ask("/phone/picture", {"prefs": prefs, "zone": "America/New_York"})
        self.assertEqual(code, 200); self.assertIn("reminders", r); self.assertGreaterEqual(len(r["plans"]), 4)
        self.assertIn("Read", [x["title"] for d in r["plans"][0]["days"] for x in d["rows"]] + [x["title"] for x in r["plans"][-3]["days"][0]["rows"]])
        for b in ({}, {"prefs": 1}, {"prefs": prefs, "zone": 5}): self.assertEqual(self.ask("/phone/picture", b)[0], 400)
        self.assertEqual(self.ask("/phone/picture", {"prefs": prefs}, who="someone@example.com")[0], 403)

    def test_bad_requests(self):
        for b in ({}, [], {"key": "x", "ops": []}, {"key": "key-00005"}, {"key": "key-00005", "ops": ["x"]}, {"key": "key-00005", "ops": [{"op": "explode"}]}): self.assertEqual(self.ask("/phone/change", b)[0], 400, b)

    def test_what_is_left_out(self):
        item = lambda **k: {"id": "plan/a.md", "status": "To do", "done": "", "notes": "", "path": "/private", **k}
        event = lambda n: {"id": str(n), "title": "x", "start": f"{TODAY + timedelta(n)}T12:00:00Z", "end": f"{TODAY + timedelta(n)}T13:00:00Z", "guests": 4}
        s = trimmed({"items": [item(notes="n" * 5000), item(status="Done", done=TODAY.isoformat()), item(status="Done", done="2020-01-01")], "colors": {}, "tabs": [], "names": {}, "settings": {},
                     "calendar": {"status": "ok", "calendars": [], "events": [event(n) for n in (-30, 0, 3, 60)]}})
        self.assertEqual(len(s["items"]), 2); self.assertEqual(len(s["items"][0]["notes"]), 3000); self.assertNotIn("path", s["items"][0])
        self.assertEqual([e["id"] for e in s["calendar"]["events"]], ["0", "3"]); self.assertNotIn("guests", s["calendar"]["events"][0])


if __name__ == "__main__": unittest.main()
