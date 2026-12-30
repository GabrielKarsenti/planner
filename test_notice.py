"""Run with: python3 test_notice.py. What he really did is checked off with its time, and nothing else is."""
import json, sys, tempfile, threading, time, unittest
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
sys.argv = ["server.py"]
import server
from notice import Notice, quoted, shown, spent
from voice import QUIET

NOW = time.time(); TODAY = datetime.now().date().isoformat()
def note(root, folder, title, **f):
    p = root / "Open Work" / folder / f"{title}.md"
    p.write_text("---\ntype: %s\n%s---\n\nSome notes.\n" % ("plan-item" if folder == "Planner Items" else "open-item", "".join(f"{k}: {v}\n" for k, v in {"status": "To do", "area": "Projects", "minutes": 20, **f}.items()))); return p

class FakeVoice:
    """Stands in for the model: it gives the answers it was told to, in order."""
    def __init__(self): self.busy, self.used, self.asked, self.answers = 0, 0, [], []; self.brain = SimpleNamespace(lock=threading.Lock(), ask=self.reply, stop=lambda: None)
    def ready_brain(self): pass
    def reply(self, q, wait): self.asked.append(q); return self.answers.pop(0)
class FakeChats:
    def __init__(self): self.all = []
    def load(self): return SimpleNamespace(safe=lambda t: t)
    def since(self, start): return list(self.all)

NOTHING = {"happened": "", "finished": [], "work": {"title": "", "complete": False, "proof": ""}}
YES = {"asks": "", "shown": "", "left": "nothing", "done": True}

class Noticing(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp()); self.data = self.root / "data"; self.data.mkdir()
        for d in ("Planner Items", "Open Items"): (self.root / "Open Work" / d).mkdir(parents=True)
        self.vault, self.voice, self.chats = server.Vault(self.root), FakeVoice(), FakeChats()
        self.journal = self.root / "journal.json"; self.n = self.fresh({"since": NOW - 4000})
    def fresh(self, saved): return Notice(self.vault, self.voice, self.data, server.LOCK, lambda f, d: saved, lambda p, b: p.write_bytes(b), chats=self.chats, journal=self.journal)
    def item(self, title): return next(i for i in self.vault.items() if i["title"] == title)
    def chat(self, *said, link="claude://a", key="a", title="Poster chat"): self.chats.all = [(key, title, link, [(NOW - ago, who, text) for ago, who, text in said])]
    def finds(self, proof, n=1): return {**NOTHING, "finished": [{"task": n, "proof": proof}]}

    def test_a_finished_to_do_gets_its_time(self):
        note(self.root, "Planner Items", "Print the lab poster"); self.chat((1000, "You", "I printed the lab poster at the library"), (900, "Claude", "Great."))
        self.voice.answers = [self.finds("I printed the lab poster"), YES]
        self.assertEqual(self.n.run(NOW), 1); i = self.item("Print the lab poster")
        self.assertEqual((i["status"], i["done"], i["ended"], i["took"]), ("Done", datetime.fromtimestamp(NOW - 1000).date().isoformat(), f"{datetime.fromtimestamp(NOW - 1000):%H:%M}", 20))
        s = self.n.state(self.vault.items()); self.assertEqual(s["items"][0]["how"], "checked")
        self.vault.take_back(s["undo"]); self.assertEqual(self.item("Print the lab poster")["status"], "To do"); self.assertEqual(self.n.state()["items"], [])

    def test_undone_or_read_means_never_again(self):
        note(self.root, "Planner Items", "Print the lab poster"); self.chat((1000, "You", "I printed the lab poster"), (900, "Claude", "Great."))
        self.voice.answers = [self.finds("I printed the lab poster"), YES]; self.n.run(NOW); self.vault.take_back(self.n.token)
        self.assertEqual(self.n.run(NOW), 0); self.assertEqual(len(self.voice.asked), 2)  # nothing new, so the model isn't asked
        self.chat((1000, "You", "I printed the lab poster"), (900, "Claude", "Great."), (500, "You", "the lab poster is printed"), (400, "Claude", "Yes."))
        self.voice.answers = [NOTHING]; self.n.run(NOW); self.assertEqual(self.voice.asked[-1]["tasks"], [])

    def test_made_up_proof_and_doubt_change_nothing(self):
        note(self.root, "Planner Items", "Print the lab poster"); self.chat((1000, "You", "how do I print the lab poster?"), (900, "Claude", "Use the library."))
        self.voice.answers = [self.finds("the lab poster was printed and hung up in the hallway")]; self.assertEqual(self.n.run(NOW), 0)
        self.n = self.fresh({"since": NOW - 4000}); self.voice.answers = [self.finds("how do I print the lab poster"), {**YES, "left": "print it", "done": False}]; self.assertEqual(self.n.run(NOW), 0)
        self.assertEqual(self.item("Print the lab poster")["status"], "To do")

    def test_another_chats_word_is_only_a_question(self):
        note(self.root, "Planner Items", "Print the lab poster"); self.chat((1000, "You", "status of the poster?"), (900, "Claude", "The lab poster was printed yesterday."))
        self.voice.answers = [self.finds("The lab poster was printed"), YES]; self.assertEqual(self.n.run(NOW), 0)
        q = self.n.state(self.vault.items())["maybe"]; self.assertEqual([m["title"] for m in q], ["Print the lab poster"])
        self.n.answer({"id": q[0]["id"], "yes": True}); i = self.item("Print the lab poster"); self.assertEqual((i["status"], i["ended"]), ("Done", q[0]["ended"])); self.assertEqual(self.n.state(self.vault.items())["maybe"], [])

    def test_not_yet_isnt_asked_again(self):
        note(self.root, "Open Items", "Swoop - Try it", next='"Ask Swoop to write a prompt"', project="Swoop"); ago = lambda n: datetime.utcfromtimestamp(NOW - n).isoformat() + "Z"
        entry = lambda n: {"at": ago(n), "kind": "request", "app": "Claude", "text": "write a prompt for the poster", "reply": {"text": "Sent."}}
        self.journal.write_text(json.dumps({"entries": [{"at": ago(990)}, {"at": ago(980), "text": "Claude asked: write a prompt"}, entry(900)]}))
        self.voice.answers = [{"finished": [{"task": 1, "proof": "write a prompt for the poster"}]}, YES]; self.n.run(NOW)
        self.assertNotIn("Claude asked", self.voice.asked[0]["record"]); q = self.n.state(self.vault.items())["maybe"]; self.assertEqual(len(q), 1); self.n.answer({"id": q[0]["id"], "yes": False})
        self.journal.write_text(json.dumps({"entries": [entry(300)]})); self.voice.answers = [{"finished": [{"task": 1, "proof": "write a prompt for the poster"}]}, YES]; self.n.run(NOW)
        self.assertEqual(self.n.state(self.vault.items())["maybe"], []); self.assertNotEqual(self.item("Swoop - Try it")["status"], "Done")

    def test_a_step_added_afterwards_isnt_done_by_it(self):
        self.n.run(NOW); note(self.root, "Planner Items", "Print the lab poster"); self.n.ended()
        self.chat((1000, "You", "I printed the lab poster"), (900, "Claude", "Great.")); self.voice.answers = [NOTHING]; self.n.run(NOW)
        self.assertEqual(self.voice.asked[-1]["tasks"], [])

    def test_repeats_and_school_work_are_left_alone(self):
        note(self.root, "Planner Items", "Print the lab poster", repeat="Weekly"); note(self.root, "Planner Items", "Print the poster", source="canvas:1"); note(self.root, "Planner Items", "Print a poster", status="Later")
        self.chat((1000, "You", "I printed the lab poster"), (900, "Claude", "Great.")); self.voice.answers = [NOTHING]; self.n.run(NOW); self.assertEqual(self.voice.asked[0]["tasks"], [])

    def test_work_that_was_never_a_to_do_is_added_once(self):
        work = lambda p: {**NOTHING, "work": {"title": "Fix the garage printer", "complete": True, "proof": p}}; note(self.root, "Planner Items", "Call the bank")
        self.chat((1000, "You", "the printer is jammed"), (900, "Claude", "The printer works again.")); self.voice.answers = [work("The printer works again")]; self.assertEqual(self.n.run(NOW), 1)
        i = self.item("Fix the garage printer"); self.assertEqual((i["status"], i["ended"]), ("Done", f"{datetime.fromtimestamp(NOW - 900):%H:%M}"))
        self.assertIn("took_by: estimate", (self.root / "Open Work" / "Planner Items" / "Fix the garage printer.md").read_text())
        self.chat((1000, "You", "the printer is jammed"), (900, "Claude", "The printer works again."), (600, "You", "and the tray?"), (500, "Claude", "The tray is fixed too.")); self.voice.answers = [work("The tray is fixed too")]; self.n.run(NOW)
        same = [i for i in self.vault.items() if "printer" in i["title"]]; self.assertEqual(len(same), 1)
        if same[0]["done"] == datetime.fromtimestamp(NOW - 500).date().isoformat(): self.assertEqual(same[0]["ended"], f"{datetime.fromtimestamp(NOW - 500):%H:%M}")

    def test_a_chat_still_going_waits(self):
        self.chat((60, "You", "hello"), (20, "Claude", "hi")); self.assertEqual(self.n.run(NOW), 0); self.assertEqual(self.voice.asked, [])
        self.chat((600, "You", "hello")); self.n.run(NOW); self.assertEqual(self.voice.asked, [])

    def test_done_elsewhere_gets_the_time(self):
        p = note(self.root, "Planner Items", "Call the bank"); self.n.ended(); p.write_text(p.read_text().replace("To do", "Done")); self.n.ended()
        i = self.item("Call the bank"); self.assertEqual((i["done"], len(i["ended"])), (TODAY, 5))
        d = note(self.root, "Planner Items", "Buy a cable"); self.n.ended(); d.write_text(d.read_text().replace("To do", "Done").replace("Some notes.", "Not needed any more.")); self.n.ended(); self.assertFalse(self.item("Buy a cable").get("ended"))
        note(self.root, "Planner Items", "Old thing", status="Done"); self.n.ended(); self.assertFalse(self.item("Old thing").get("ended"))  # it was never seen open

    def test_a_model_that_fails_loses_nothing(self):
        note(self.root, "Planner Items", "Print the lab poster"); self.chat((1000, "You", "I printed the lab poster"), (900, "Claude", "Great."))
        def broken(q, wait): raise OSError("gone")
        self.voice.brain.ask = broken
        with self.assertRaises(OSError): self.n.run(NOW)
        self.assertNotIn("a", self.n.saved["marks"]); self.assertEqual(self.voice.busy, 0)

    def test_the_model_lets_go_soon(self):
        note(self.root, "Planner Items", "Call the bank"); self.chat((1000, "You", "hello there"), (900, "Claude", "Hi.")); self.voice.answers = [NOTHING]; self.n.run(NOW)
        self.assertTrue(0 < self.voice.used + QUIET - time.time() <= 30)
        self.voice.used = just = time.time(); self.voice.answers = [NOTHING]; self.n.ask({}); self.assertEqual(self.voice.used, just)  # his voice keeps it longer

    def test_small_things(self):
        l = [(1, "You", "one two three"), (2, "Claude", "The poster was printed on Monday")]
        self.assertEqual(quoted("poster was printed", l), l[1]); self.assertIsNone(quoted("ok", l)); self.assertIsNone(quoted("", l))
        self.assertLess(len(shown([(n, "You", "x" * 3000) for n in range(50)])), 9500); self.assertEqual(spent([(0, "You", ""), (7200, "You", "")]), 15)

if __name__ == "__main__": unittest.main()
