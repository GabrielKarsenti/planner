"""Run with: python3 test_chats.py"""
import json, sys, tempfile, threading, unittest
from pathlib import Path
sys.argv = ["server.py"]
import server
from chats import ChatTodos

DAY = 86400


class Fake:
    def __init__(self): self.chats = []
    def tabs(self): return [{"name": "Swoop", "area": "Projects", "project": "Swoop"}]
    def talks(self): return self.chats


class Todos(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory(); root = Path(self.dir.name)
        for k in server.FOLDERS.values(): (root / k).mkdir(parents=True)
        self.v, self.s, data = server.Vault(root), Fake(), root / "data"
        load = lambda n, d: json.loads((data / n).read_text()) if (data / n).exists() else d
        self.t = ChatTodos(self.v, self.s, data, threading.RLock(), load, server.write)
        self.v.renamed = lambda moved: None

    def tearDown(self): self.dir.cleanup()

    def chat(self, note="install the Mac fix", asks=True, last=0, **o): self.s.chats = [{"id": "local_11111111", "title": "Swoop design", "tab": "Swoop", "link": "claude://claude.ai/epitaxy/local_11111111", "last": last, "asks": asks, "note": note, **o}]
    def run_at(self, now): self.t.match(now); return [(i["title"], i["status"], i["next"]) for i in self.v.items()]

    def test_made_once_then_checked_off(self):
        self.chat()
        self.assertEqual(self.run_at(60), [])  # still in the chat
        self.assertEqual(self.run_at(DAY), [("Install the Mac fix", "To do", "")])
        self.assertEqual(len(self.run_at(DAY)), 1)
        self.assertEqual(self.v.items()[0]["project"], "Swoop")
        self.chat(asks=False)
        self.assertEqual(self.run_at(DAY)[0][1], "Done")

    def test_a_new_question(self):
        self.chat(); self.run_at(DAY); self.chat("which colour do you want?")
        self.assertEqual(self.run_at(DAY), [("Answer Claude in “Swoop design”", "To do", "Which colour do you want?")])

    def test_his_own_wording_stays(self):
        self.chat(); self.run_at(DAY)
        self.v.update({"id": self.v.items()[0]["id"], "changes": {"title": "Mine"}}); self.chat("something else")
        self.assertEqual([x[0] for x in self.run_at(DAY)], ["Mine"])

    def test_deleted_stays_deleted_until_it_asks_again(self):
        self.chat(); self.run_at(DAY); self.v.delete({"id": self.v.items()[0]["id"]})
        self.assertEqual(self.run_at(DAY), [])
        self.chat("pick a size"); self.assertEqual(self.run_at(DAY)[0][0], "Pick a size")

    def test_no_double_old_or_tiny(self):
        self.chat(); self.assertEqual(self.run_at(20 * DAY), [])
        self.chat("approve it within 45 seconds"); self.assertEqual(self.run_at(DAY), [])
        self.chat(); self.v.create({"fields": {"title": "Has it", "chat": "claude://claude.ai/epitaxy/local_11111111"}})
        self.assertEqual([x[0] for x in self.run_at(DAY)], ["Has it"])

    def test_done_by_hand_stays_done(self):
        self.chat(); self.run_at(DAY); self.v.update({"id": self.v.items()[0]["id"], "changes": {"status": "Done"}})
        self.assertEqual([x[1] for x in self.run_at(DAY)], ["Done"])


unittest.main()
