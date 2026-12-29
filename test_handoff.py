"""Run with: python3 test_handoff.py. Uses a pretend Claude and a pretend Swoop, so nothing real is started."""
import json, socket, sys, tempfile, threading, time, unittest
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit
sys.argv = ["server.py"]
import server
from handoff import Handoff

SESSION = "11111111-2222-4333-8444-555555555555"


class Send(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory(dir="/tmp"); root = self.root = Path(self.dir.name)
        for k in server.FOLDERS.values(): (root / "v" / k).mkdir(parents=True)
        for p in ("School", "Off Pillow", "Insomnia"): (root / "p" / p).mkdir(parents=True)
        self.v, data, self.calls, self.out = server.Vault(root / "v"), root / "data", [], SimpleNamespace(returncode=0, stdout="", stderr="")
        load = lambda n, d: json.loads((data / n).read_text()) if (data / n).exists() else d
        def run(words, **more): self.calls.append((words, more)); return self.out
        self.h = Handoff(self.v, lambda i: i["project"], lambda: ["Off Pillow", "School"], data, threading.RLock(), load, server.write, server.Bad, projects=root / "p", chats=root / "chats", talks=root / "talks", door=root / "s", run=run)
        self.v.renamed = self.h.renamed
        self.id = self.add("Off Pillow - Domain", "Off Pillow")

    def tearDown(self): self.dir.cleanup()
    def add(self, name, project):
        (self.root / "v/Open Work/Open Items" / f"{name}.md").write_text(f'---\ntype: open-item\nproject: "{project}"\nstatus: Needs me\nnext: "Renew it."\n---\nBody\n')
        return f"open/{name}.md"
    def link(self, n=0): u = urlsplit(self.calls[n][0][1]); q = parse_qs(u.query); return u.scheme + "://" + u.netloc + u.path, q["q"][0], q["folder"][0]
    def chat(self, words, name="local_" + SESSION, made=None):
        """A chat the app started, the way it keeps them."""
        for d in ("chats/a/b", "talks/x"): (self.root / d).mkdir(parents=True, exist_ok=True)
        (self.root / f"chats/a/b/{name}.json").write_text(json.dumps({"sessionId": name, "cliSessionId": name[6:], "createdAt": made or time.time() * 1000}))
        (self.root / f"talks/x/{name[6:]}.jsonl").write_text(json.dumps({"message": words}))
    def item(self): return self.h.item(self.id)
    def now(self): return self.h.state(self.v.items()).get(self.id)
    def swoop(self, *replies):
        self.heard, s = [], socket.socket(socket.AF_UNIX); s.bind(str(self.root / "s")); s.listen()
        def serve():
            for r in replies:
                c, _ = s.accept(); self.heard.append(json.loads(c.recv(9999))); c.sendall(json.dumps(r).encode() + b"\n"); c.close()
            s.close()
        threading.Thread(target=serve, daemon=True).start()

    def test_claude_gets_a_draft_for_its_section(self):
        self.assertEqual(self.h.send({"id": self.id, "to": "claude"}), {"place": "Off Pillow"})
        where, words, folder = self.link()
        self.assertEqual((where, folder), ("claude://code/new", str(self.root / "p/Off Pillow")))
        self.assertTrue(words.startswith("Domain\n")); self.assertIn("section “Off Pillow”", words); self.assertIn("Renew it.", words)
        self.assertEqual(self.now()["state"], "waiting"); self.assertEqual((self.item()["status"], self.item()["chat"]), ("Needs me", ""))

    def test_sections_and_folders(self):
        i = self.item()
        self.assertEqual(self.h.place({**i, "area": "Classes", "project": "ENGR 110L"}), ("School", self.root / "p/School"))
        self.assertEqual(self.h.place({**i, "project": "Noctal"}), ("", self.root / "p/Insomnia"))
        self.assertEqual(self.h.place({**i, "project": "Cooling Laptop"})[1], self.root / "v")
        self.assertNotIn("sidebar section", self.h.brief(i, "", "x"))

    def test_started_chat_is_linked(self):
        self.h.send({"id": self.id, "to": "claude"}); words = self.link()[1]
        self.chat("Something else"); self.assertEqual(self.h.match(), 1); self.assertIsNotNone(self.now())
        self.chat(words, "local_old-chat-1", 1000); self.assertEqual(self.h.match(), 1)
        self.chat(words); self.assertEqual(self.h.match(), 0)
        self.assertEqual((self.item()["status"], self.item()["chat"]), ("In progress", f"claude://claude.ai/epitaxy/local_{SESSION}")); self.assertIsNone(self.now())

    def test_again_never_mind_and_old_drafts(self):
        self.h.send({"id": self.id, "to": "claude"}); self.h.send({"id": self.id, "to": "claude"})
        self.chat(self.link(0)[1]); self.assertEqual(self.h.match(), 1)  # only the newest one counts
        self.h.stop({"id": self.id}); self.assertIsNone(self.now()); self.assertEqual((self.item()["status"], self.h.match()), ("Needs me", 0))
        self.h.send({"id": self.id, "to": "claude"}); self.h.keep(self.id, {**self.h.all()[self.id], "at": 1}); self.assertEqual(self.h.match(), 0); self.assertIsNone(self.now())

    def test_looks_by_itself(self):
        threading.Thread(target=self.h.keep_matched, daemon=True).start(); time.sleep(.1)
        run = self.h.run
        def start(words, **more): self.out2 = run(words, **more); self.chat(self.link()[1], made=time.time() * 1000 + 5); return self.out2
        self.h.run = start; self.h.send({"id": self.id, "to": "claude"})
        for _ in range(60):
            if self.item()["chat"]: break
            time.sleep(.1)
        self.assertTrue(self.item()["chat"])

    def group(self):
        ids = [self.id, self.add("Off Pillow - Logo", "Off Pillow"), self.add("Insomnia - Test", "Insomnia")]
        self.assertEqual(self.h.send_all({"ids": ids + ids[:1]}), {"place": "", "sent": 3})
        where, words, folder = self.link()
        self.assertEqual((len(self.calls), where, folder), (1, "claude://code/new", str(self.root / "v")))
        codes = [self.h.all()[i]["job"] for i in ids]
        self.assertEqual(len(set(codes)), 3)
        for c in codes: self.assertEqual(words.count(f"Planner task {c}"), 1)
        for w in ("1. Domain\n", "3. Test\n", f"Folder: {self.root}/p/Insomnia", "What to do: Renew it."): self.assertIn(w, words)
        return ids, words, codes

    def test_several_go_in_one_message(self):
        ids, words, codes = self.group()
        self.assertEqual({self.h.state(self.v.items())[i]["state"] for i in ids}, {"waiting"})
        self.chat(words); self.h.match()
        self.assertEqual({self.h.state(self.v.items())[i]["state"] for i in ids}, {"waiting"})  # the chat that starts the others isn't the chat for any task
        self.chat(f"Domain\nPlanner task {codes[0]}", "local_22222222-2222-4333-8444-555555555555"); self.h.match()
        self.assertTrue(self.item()["chat"].endswith("22222222-2222-4333-8444-555555555555")); self.assertEqual(self.h.item(ids[1])["chat"], "")

    def test_one_chat_that_does_them_all(self):
        ids, words, _ = self.group()
        self.h.keep(ids[0], {**self.h.all()[ids[0]], "at": int(time.time() * 1000) - 700_000})
        self.chat(words, made=time.time() * 1000 - 650_000); self.h.match()
        self.assertTrue(self.item()["chat"].endswith(SESSION))

    def test_several_from_one_project_open_its_folder(self):
        self.h.send_all({"ids": [self.id, self.add("Off Pillow - Logo", "Off Pillow")]}); self.assertEqual(self.link()[2], str(self.root / "p/Off Pillow"))

    def test_several_refuses_and_changes_nothing(self):
        two = self.add("Off Pillow - Logo", "Off Pillow")
        for ids in ([], "x", [self.id, 5], [self.id, "open/nope.md"], [str(n) for n in range(11)]):
            with self.assertRaises(server.Bad): self.h.send_all({"ids": ids})
        self.out.returncode = 1
        with self.assertRaises(server.Bad): self.h.send_all({"ids": [self.id, two]})
        self.assertEqual((self.h.all(), self.h.starting), ({}, set()))

    def test_ten_long_ones_still_fit(self):
        ids = [self.add(f"Off Pillow - Long {n}", "Off Pillow") for n in range(10)]
        for i in ids: p = self.root / "v/Open Work/Open Items" / i[5:]; p.write_text(p.read_text().replace("Renew it.", "Write “café” " * 300))
        self.assertEqual(self.h.send_all({"ids": ids})["sent"], 10); self.assertLessEqual(len(self.link()[1]), 14000)

    def test_failed_start_changes_nothing(self):
        self.out = SimpleNamespace(returncode=1, stdout="", stderr="")
        with self.assertRaisesRegex(server.Bad, "didn't open"): self.h.send({"id": self.id, "to": "claude"})
        self.assertEqual(self.item()["status"], "Needs me"); self.assertIsNone(self.now()); self.assertFalse(self.h.starting)

    def test_swoop(self):
        self.swoop({"id": "J", "state": "working", "text": ""}, {"id": "J", "state": "approval", "text": "Wait for the user."}, {"id": "J", "state": "done", "text": "Done."})
        self.h.send({"id": self.id, "to": "swoop"})
        self.assertEqual((self.heard[0]["kind"], self.heard[0]["text"], self.heard[0]["app"]), ("start", "Renew it.", "Planner"))
        self.assertEqual(self.now()["state"], "asks"); self.assertEqual(self.now()["state"], "done"); self.assertEqual(self.now()["note"], "Done.")

    def test_swoop_refuses_or_is_closed(self):
        with self.assertRaisesRegex(server.Bad, "isn't answering"): self.h.send({"id": self.id, "to": "swoop"})
        self.swoop({"id": "", "state": "refused", "text": "Swoop is busy."})
        with self.assertRaisesRegex(server.Bad, "busy"): self.h.send({"id": self.id, "to": "swoop"})
        self.assertEqual(self.item()["status"], "Needs me")

    def test_rename_and_bad_ids(self):
        self.h.send({"id": self.id, "to": "claude"}); self.h.renamed({self.id: "open/New.md"})
        self.assertIn("open/New.md", self.h.all())
        for b in ({}, {"id": self.id, "to": "x"}, {"id": "open/../../x.md", "to": "claude"}):
            with self.assertRaises(server.Bad): self.h.send(b)


if __name__ == "__main__": unittest.main()
