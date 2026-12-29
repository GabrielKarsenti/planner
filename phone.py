"""The iPhone app's way in. It is separate from the page's own address and stays shut until an owner is set.

It only listens on this Mac. Tailscale passes requests on from the owner's own devices and says whose they are in a
header, which it removes when a device sends one itself. Nothing here can open files, send chats or change settings.
The widgets can't run the planner's rules themselves, so this runs them on the Mac and sends the result.
"""
import gzip, hashlib, json, os, re, subprocess, threading
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PORT = 8017
WHO = "Tailscale-User-Login"
ITEM = ("id", "kind", "title", "status", "area", "project", "day", "time", "minutes", "due", "repeat", "next", "done", "ended", "took", "log", "accepted", "matters", "tab")
EVENT = ("id", "title", "start", "end", "allDay", "calendar", "free", "declined", "place", "ext")
AHEAD, NOTES, KEPT = 15, 3000, 300
RULES = Path(__file__).resolve().parent / "iPhone" / "App" / "rules.js"
# macOS runs this with its own JavaScript engine. The state comes in through stdin, so it's never on a command line or in a file.
RUN = """ObjC.import('Foundation')
function run(a) {
  const all = ObjC.unwrap($.NSString.alloc.initWithDataEncoding($.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile, 4))
  ;(0, eval)(ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(a[0], 4, null)))
  const b = JSON.parse(all)
  return globalThis.picture(b.state, '[]', b.prefs, Date.now())
}"""


def drawn(state, prefs, zone=""):
    """What the widgets show, worked out by the same rules as the app, on the phone's own clock."""
    env = {**os.environ, **({"TZ": zone} if re.fullmatch(r"[A-Za-z_]+(/[A-Za-z0-9_+-]+){0,2}", zone) else {})}
    r = subprocess.run(["/usr/bin/osascript", "-l", "JavaScript", "-e", RUN, str(RULES)], input=json.dumps({"state": json.dumps(state), "prefs": json.dumps(prefs)}).encode(), capture_output=True, timeout=15, env=env)
    if r.returncode: raise OSError(0, "The planner's rules didn't run")
    return json.loads(r.stdout)


def trimmed(s, today=None):
    """What the phone shows: open tasks, what was finished today, and two weeks of events."""
    today = today or date.today()
    items = [{**{k: i[k] for k in ITEM if k in i}, "notes": (i.get("notes") or "")[:NOTES]} for i in s["items"] if i["status"] != "Done" or i.get("done") == today.isoformat()]
    first, last = today - timedelta(1), today + timedelta(AHEAD)
    def near(e):
        a, z = (datetime.fromisoformat(e[k].replace("Z", "+00:00")).date() for k in ("start", "end"))
        return z >= first and a <= last
    cal = s["calendar"]
    return {"items": items, "colors": s["colors"], "tabs": s["tabs"], "names": s["names"], "settings": s["settings"],
            "calendar": {"status": cal["status"], "calendars": cal["calendars"], "events": [{k: e[k] for k in EVENT if k in e} for e in cal["events"] if near(e)]}}


class Phone:
    def __init__(self, vault, state, wake, data, lock, load, write, bad):
        self.v, self.state, self.wake, self.data, self.lock, self.load, self.write, self.Bad = vault, state, wake, data, lock, load, write, bad
        self.drawing = threading.Lock()
        self.owner = str(load("phone.json", {}).get("owner", "")).strip().lower()

    def change(self, b):
        """Saves what was done on the phone once, even when the phone didn't hear the answer and sends it again."""
        key, ops = b.get("key"), b.get("ops")
        if not isinstance(key, str) or not re.fullmatch(r"[\w-]{8,64}", key): raise self.Bad("The planner couldn't read that change.")
        if not isinstance(ops, list) or not all(isinstance(o, dict) for o in ops): raise self.Bad("Nothing to save.")
        with self.lock:
            seen = self.load("phone-seen.json", {})
            if key in seen: return seen[key]
            now = {i["id"]: i for i in self.v.items()} if any(o.get("was") for o in ops) else {}
            for o in ops:
                was, item = o.get("was"), now.get(o.get("id"))
                if not was: continue
                if not isinstance(was, dict): raise self.Bad("The planner couldn't read that change.")
                if not item: raise self.Bad("That task was renamed or removed on the Mac, so the change from your phone was left out.")
                if any((item.get(k) or "") != (v or "") for k, v in was.items()): raise self.Bad(f"“{item['title']}” changed on the Mac first, so the change from your phone was left out.")
            r = self.v.change([{k: v for k, v in o.items() if k != "was"} for o in ops])
            seen[key] = r
            self.write(self.data / "phone-seen.json", json.dumps(dict(list(seen.items())[-KEPT:])).encode())
        self.wake()
        return r

    def picture(self, b):
        prefs, zone = b.get("prefs"), b.get("zone", "")
        if not isinstance(prefs, dict) or not isinstance(zone, str): raise self.Bad("The planner couldn't read that.")
        with self.drawing: return drawn(trimmed(self.state()), prefs, zone)  # one at a time, to stay light on the Mac

    def undo(self, b):
        self.v.take_back(b.get("token")); self.wake()
        return {}

    def start(self, port=PORT):
        """Opens the door, but only for the owner named in phone.json."""
        if not self.owner: return None
        phone = self
        class Door(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            timeout = 60
            def log_message(self, *a): pass

            def out(self, code, body, more={}):
                body = body if isinstance(body, bytes) else json.dumps(body).encode()
                self.send_response(code)
                for k, v in {**({} if code == 304 else {"Content-Type": "application/json; charset=utf-8", "Content-Length": len(body)}), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", **more}.items(): self.send_header(k, str(v))
                self.end_headers()
                if code != 304: self.wfile.write(body)

            def his(self):  # a website can't send this header without asking first, and nothing here says yes to that
                return self.headers.get("Origin") is None and self.headers.get(WHO, "").strip().lower() == phone.owner

            def do_GET(self):
                if not self.his(): return self.out(403, {})
                if self.path == "/phone/ping": return self.out(200, {"planner": 2})
                if self.path != "/phone/state": return self.out(404, {})
                body = json.dumps(trimmed(phone.state()), sort_keys=True).encode()
                tag = f'"{hashlib.blake2b(body, digest_size=12).hexdigest()}"'
                if self.headers.get("If-None-Match") == tag: return self.out(304, b"", {"ETag": tag})
                more = {"ETag": tag, "Vary": "Accept-Encoding"}
                if "gzip" in self.headers.get("Accept-Encoding", ""): body, more["Content-Encoding"] = gzip.compress(body, 5), "gzip"
                self.out(200, body, more)

            def do_POST(self):
                try: size = int(self.headers.get("Content-Length") or 0)
                except ValueError: size = -1
                if not self.his() or self.headers.get("Content-Type") != "application/json" or not 0 < size <= 100000:
                    self.close_connection = True; return self.out(403, {})
                try:
                    b, act = json.loads(self.rfile.read(size)), {"/phone/change": phone.change, "/phone/undo": phone.undo, "/phone/picture": phone.picture}.get(self.path)
                    if not act: return self.out(404, {})
                    self.out(200, act(b))
                except subprocess.TimeoutExpired: self.out(500, {"error": "The planner took too long."})
                except phone.Bad as e: self.out(400, {"error": str(e)})
                except (ValueError, TypeError, AttributeError, KeyError): self.out(400, {"error": "The planner couldn't read that change."})
                except OSError as e: self.out(500, {"error": f"The note couldn't be saved: {e.strerror}."})
        server = ThreadingHTTPServer(("127.0.0.1", port), Door)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return server
