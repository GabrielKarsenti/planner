"""Run with: python3 test_handoff.py. Uses a pretend Claude and a pretend Swoop, so nothing real is started."""
import json, socket, sys, tempfile, threading, unittest
from pathlib import Path
from types import SimpleNamespace
sys.argv = ["server.py"]
import server
from handoff import Handoff

SESSION = "11111111-2222-4333-8444-555555555555"


class Send(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory(dir="/tmp"); root = self.root = Path(self.dir.name)
        for k in server.FOLDERS.values(): (root / "v" / k).mkdir(parents=True)
        for p in ("School", "Off Pillow", "Insomnia"): (root / "p" / p).mkdir(parents=True)
        self.v, data, self.calls, self.out = server.Vault(root / "v"), root / "data", [], SimpleNamespace(returncode=0, stdout="backgrounded · abcd1234 · x\n", stderr="")
        load = lambda n, d: json.loads((data / n).read_text()) if (data / n).exists() else d
        def run(words, **more): self.calls.append((words, more)); return self.out
        self.h = Handoff(self.v, lambda i: i["project"], data, threading.RLock(), load, server.write, server.Bad, projects=root / "p", claude=root / "claude", jobs=root / "jobs", door=root / "s", run=run)
        self.v.renamed = self.h.renamed
        self.id = self.add("Off Pillow - Domain", "Off Pillow")

    def tearDown(self): self.dir.cleanup()
    def add(self, name, project):
        (self.root / "v/Open Work/Open Items" / f"{name}.md").write_text(f'---\ntype: open-item\nproject: "{project}"\nstatus: Needs me\nnext: "Renew it."\n---\nBody\n')
        return f"open/{name}.md"
    def job(self, **s): d = self.root / "jobs/abcd1234"; d.mkdir(parents=True, exist_ok=True); (d / "state.json").write_text(json.dumps({"sessionId": SESSION, **s}))
    def item(self): return self.h.item(self.id)
    def now(self): return self.h.state(self.v.items()).get(self.id)
    def swoop(self, *replies):
        self.heard, s = [], socket.socket(socket.AF_UNIX); s.bind(str(self.root / "s")); s.listen()
        def serve():
            for r in replies:
                c, _ = s.accept(); self.heard.append(json.loads(c.recv(9999))); c.sendall(json.dumps(r).encode() + b"\n"); c.close()
            s.close()
        threading.Thread(target=serve, daemon=True).start()

    def test_claude_starts_in_the_project(self):
        self.assertEqual(self.h.send({"id": self.id, "to": "claude"}), {"place": "Off Pillow"})
        words, more = self.calls[0]
        self.assertEqual(more["cwd"], str(self.root / "p/Off Pillow")); self.assertIn("--bg", words); self.assertEqual(words[words.index("--permission-mode") + 1], "auto")
        self.assertIn("Renew it.", words[-1]); self.assertIn("Domain", words[-1]); self.assertNotIn("CLAUDECODE", more["env"])
        self.assertEqual(self.item()["status"], "In progress"); self.assertEqual(self.now()["state"], "working")
        with self.assertRaises(server.Bad): self.h.send({"id": self.id, "to": "swoop"})
        self.assertEqual(len(self.calls), 1)

    def test_other_folders(self):
        i = self.item()
        self.assertEqual(self.h.place({**i, "area": "Classes", "project": "ENGR 110L"}), ("ENGR 110L", self.root / "p/School"))
        self.assertEqual(self.h.place({**i, "project": "Noctal"})[1], self.root / "p/Insomnia")
        self.assertEqual(self.h.place({**i, "project": "Cooling Laptop"})[1], self.root / "v")

    def test_question_then_open(self):
        self.h.send({"id": self.id, "to": "claude"}); self.job(state="working", tempo="blocked", needs="answer: Red or blue?")
        self.assertEqual((self.now()["state"], self.now()["note"]), ("asks", "Red or blue?"))
        self.h.open({"id": self.id})
        self.assertEqual([c[0][1:] for c in self.calls[1:]], [["stop", "abcd1234"], [f"claude://resume?session={SESSION}"]])
        self.assertEqual(self.item()["chat"], f"claude://claude.ai/epitaxy/local_{SESSION}"); self.assertIsNone(self.now())

    def test_no_open_while_working(self):
        self.h.send({"id": self.id, "to": "claude"}); self.job(state="working", tempo="busy")
        with self.assertRaises(server.Bad): self.h.open({"id": self.id})

    def test_stop_puts_it_back(self):
        self.h.send({"id": self.id, "to": "claude"}); self.job(state="working"); self.h.stop({"id": self.id})
        self.assertEqual(self.item()["status"], "Needs me"); self.assertEqual(self.now()["state"], "stopped")
        self.h.open({"id": self.id}); self.assertTrue(self.item()["chat"])

    def test_failed_start_changes_nothing(self):
        self.out = SimpleNamespace(returncode=1, stdout="", stderr="Workspace not trusted")
        with self.assertRaisesRegex(server.Bad, "trust it"): self.h.send({"id": self.id, "to": "claude"})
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
