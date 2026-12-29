"""Run with: python3 test_speed.py. Unchanged notes and answers aren't redone, and changed ones always are, in a pretend vault."""
import gzip, http.client, json, os, sys, tempfile, threading, unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
sys.argv = ["server.py"]
import server

NOTE = "---\ntype: open-item\nstatus: Needs me\nproject: Fan\nnext: \"Plan more.\"\nminutes: 15\n---\nBody\n"


class Notes(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory(dir="/tmp"); self.root = Path(self.dir.name)
        for k in server.FOLDERS.values(): (self.root / k).mkdir(parents=True)
        self.v, self.note = server.Vault(self.root), self.root / "Open Work/Open Items/Fan.md"
        self.note.write_text(NOTE)
        self.parsed, real = 0, self.v.parse
        def counted(*a): self.parsed += 1; return real(*a)
        self.v.parse = counted

    def tearDown(self): self.dir.cleanup()
    def one(self): return self.v.items()[0]

    def test_unchanged_is_read_once(self):
        self.assertEqual(self.one(), self.one())
        self.assertEqual(self.parsed, 1)

    def test_an_edit_is_seen(self):
        self.one(); st = self.note.stat()
        self.note.write_text(NOTE.replace("Body", "New!"))  # same length
        os.utime(self.note, ns=(st.st_atime_ns, st.st_mtime_ns + 1000))
        self.assertEqual(self.one()["notes"], "New!")

    def test_a_replaced_file_with_the_same_time_and_size_is_seen(self):
        self.one(); st = self.note.stat()
        server.write(self.note, NOTE.replace("Body", "Else").encode())
        os.utime(self.note, ns=(st.st_atime_ns, st.st_mtime_ns))
        self.assertEqual(self.one()["notes"], "Else")

    def test_a_rename_and_a_delete(self):
        self.one(); other = self.note.with_name("Other.md"); os.rename(self.note, other)
        self.assertEqual([i["id"] for i in self.v.items()], ["open/Other.md"])
        self.assertEqual(list(self.v.notes), [str(other)])
        other.unlink()
        self.assertEqual(self.v.items(), [])
        self.assertEqual(self.v.notes, {})

    def test_a_new_folder_changes_the_area(self):
        self.assertEqual(self.one()["area"], "Projects")
        (self.root / "Lifestyle/Fan").mkdir(parents=True)
        self.assertEqual(self.one()["area"], "Lifestyle")

    def test_copies_dont_leak(self):
        a = self.one(); a["status"], a["title"], a["minutes"] = "Done", "Changed", 999
        self.v.read("open", self.note)["status"] = "Done"
        b = self.one()
        self.assertEqual((b["status"], b["title"], b["minutes"]), ("Needs me", "Fan", 15))


class Web(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory(dir="/tmp"); root = Path(self.dir.name)
        (root / "dist").mkdir(); (root / "dist/index.html").write_text("<p>hello</p>\n" * 1000)
        self.data = {"items": ["plan"] * 2000}
        self.old = server.state, server.HERE
        server.state, server.HERE = lambda: self.data, root
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        server.A = SimpleNamespace(port=self.server.server_address[1])
        self.thread = threading.Thread(target=self.server.serve_forever, args=(0.05,), daemon=True); self.thread.start()
        self.c = http.client.HTTPConnection("127.0.0.1", server.A.port)  # one connection, so a stray body after a 304 would break the next answer

    def tearDown(self):
        self.c.close(); self.server.shutdown(); self.server.server_close()
        server.state, server.HERE = self.old; self.dir.cleanup()

    def get(self, path="/api/state", **headers):
        self.c.request("GET", path, headers={k.replace("_", "-"): v for k, v in headers.items()})
        r = self.c.getresponse()
        return r.status, r.headers, r.read()

    def safe(self, h):
        for k in ("Content-Security-Policy", "X-Content-Type-Options", "Referrer-Policy"): self.assertIn(k, h)

    def test_304_until_something_changes(self):
        code, h, body = self.get()
        self.assertEqual((code, json.loads(body), h["Cache-Control"]), (200, self.data, "no-cache"))
        code, again, body = self.get(If_None_Match=h["ETag"])
        self.assertEqual((code, body, again["ETag"], again["Cache-Control"]), (304, b"", h["ETag"], "no-cache"))
        self.safe(again)
        self.data = {"items": []}
        code, _, body = self.get(If_None_Match=h["ETag"])
        self.assertEqual((code, json.loads(body)), (200, self.data))

    def test_gzip_only_when_asked(self):
        for path in ("/api/state", "/"):
            plain = self.get(path)
            self.assertNotIn("Content-Encoding", plain[1])
            for _ in range(2):
                code, h, body = self.get(path, Accept_Encoding="br, gzip")
                self.assertEqual((code, h["Content-Encoding"], int(h["Content-Length"])), (200, "gzip", len(body)))
                self.assertEqual(gzip.decompress(body), plain[2]); self.safe(h)
            self.assertNotIn("Content-Encoding", self.get(path, Accept_Encoding="gzip;q=0")[1])

    def test_a_changed_page_is_squeezed_again(self):
        self.get("/", Accept_Encoding="gzip")
        (server.HERE / "dist/index.html").write_text("<p>newer</p>\n" * 1001)
        self.assertIn(b"newer", gzip.decompress(self.get("/", Accept_Encoding="gzip")[2]))

    def test_other_websites_are_still_refused(self):
        tag = self.get()[1]["ETag"]
        code, h, _ = self.get(Origin="http://example.com", If_None_Match=tag)
        self.assertEqual(code, 403); self.safe(h)


if __name__ == "__main__": unittest.main()
