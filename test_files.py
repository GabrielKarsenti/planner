"""Run with: python3 test_files.py. A plan opens the document it links, and nothing else, in a pretend vault."""
import sys, tempfile, unittest
from pathlib import Path
sys.argv = ["server.py"]
import server


class Files(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory(dir="/tmp"); self.root = Path(self.dir.name).resolve()
        for k in server.FOLDERS.values(): (self.root / k).mkdir(parents=True)
        self.v = server.Vault(self.root)

    def tearDown(self): self.dir.cleanup()
    def plan(self, name):
        f = self.root / name; f.write_text("x")
        link = f.as_uri().replace("(", "%28").replace(")", "%29")
        (self.root / "Open Work/Planner Items/Read it.md").write_text(f"---\ntype: plan-item\nstatus: To do\n---\n\n[{name}]({link})\n")
        return f, link
    def ask(self, link): return server.linked_file(self.v, {"id": "plan/Read it.md", "link": link})

    def test_opens_the_linked_document(self):
        f, link = self.plan("Plan (v2) é.pdf")
        self.assertEqual(self.ask(link), f)

    def test_refuses_everything_else(self):
        f, link = self.plan("Plan.pdf"); (self.root / "Other.pdf").write_text("x")
        for wrong in ((self.root / "Other.pdf").as_uri(), "https://example.com", "", str(f)):
            with self.assertRaises(server.Bad): self.ask(wrong)
        f.unlink()
        with self.assertRaises(server.Bad): self.ask(link)
        with self.assertRaises(server.Bad): self.ask(self.plan("run.command")[1])


if __name__ == "__main__": unittest.main()
