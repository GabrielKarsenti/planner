"""The iPhone app's way in. It is separate from the page's own address and stays shut until an owner is set.

It only listens on this Mac. Tailscale passes requests on from the owner's own devices and says whose they are in a
header, which it removes when a device sends one itself. Nothing here can open files, send chats or change settings.
The widgets can't run the planner's rules themselves, so this runs them on the Mac and sends the result.
"""
import gzip, hashlib, json, os, re, subprocess, threading, time
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PORT = 8017
WHO = "Tailscale-User-Login"
ITEM = ("id", "kind", "title", "status", "area", "project", "day", "time", "minutes", "due", "repeat", "monthDay", "next", "done", "ended", "took", "log", "accepted", "matters", "tab", "guessed")
EVENT = ("id", "title", "start", "end", "allDay", "calendar", "free", "declined", "place", "ext")
AHEAD, NOTES = 15, 3000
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
        try: a, z = (datetime.fromisoformat(e[k].replace("Z", "+00:00")).date() for k in ("start", "end"))
        except (KeyError, ValueError, AttributeError): return False  # one odd event doesn't keep the rest from the phone
        return z >= first and a <= last
    cal = s["calendar"]
    return {"items": items, "colors": s["colors"], "tabs": s["tabs"], "names": s["names"], "settings": s["settings"],
            "calendar": {"status": cal["status"], "calendars": cal["calendars"], "events": [{k: e[k] for k in EVENT if k in e} for e in cal["events"] if near(e)]}}


class Phone:
    def __init__(self, vault, state, wake, data, lock, load, write, bad, tidied=dict):
        self.v, self.state, self.wake, self.lock, self.Bad, self.tidied = vault, state, wake, lock, bad, tidied
        if not vault.data: vault.attach(data)
        self.drawing = threading.Lock()
        back = load("phone-back.json", {})  # what his undos took back, as the phone may still show it
        self.undone, self.keep = back if isinstance(back, dict) else {}, lambda: write(data / "phone-back.json", json.dumps(self.undone).encode())
        self.owner = str(load("phone.json", {}).get("owner", "")).strip().lower()

    def copy(self):
        """What the phone shows, and which of its own changes are already in there, so one whose answer got lost isn't counted twice."""
        with self.lock: got, s = [k for k in self.v.seen if not k.startswith("web-")][-100:], self.state()
        return {**trimmed(s), "got": got}

    def change(self, b):
        """Saves what was done on the phone once, even when the phone didn't hear the answer and sends it again."""
        key, ops = b.get("key"), b.get("ops")
        if not isinstance(key, str) or not re.fullmatch(r"[\w-]{8,64}", key): raise self.Bad("The planner couldn't read that change.")
        if not isinstance(ops, list) or not all(isinstance(o, dict) for o in ops): raise self.Bad("Nothing to save.")
        with self.lock:
            if key in self.v.seen: return self.v.seen[key]
            fitting, left = self.fit(ops, self.pressed(b.get("at")))
            r = self.v.change(fitting, key, more={"left": left} if left else {})
        self.wake()
        return r

    def pressed(self, at):
        """When it was done on the phone, which can be hours before the Mac hears about it. None when the phone didn't say."""
        if isinstance(at, bool) or not isinstance(at, (int, float)) or not 0 < at < 1e11: return None
        return datetime.fromtimestamp(max(min(at, time.time()), time.time() - 30 * 86400))

    def fit(self, ops, at):
        """The phone's change as it fits the notes now, and what had to be left out of it. Something he changed on the Mac stops it. A new name doesn't, and neither does a day that the daily tidy moved.
        Times he accepted all at once stand on their own, so one that changed on the Mac doesn't stop the others."""
        items, trail, back, out, stopped = {i["id"]: i for i in self.v.items()}, self.tidied(), {}, [], []
        apart = len(ops) > 1 and all(o.get("op") == "update" and o.get("was") for o in ops) and len({str(o.get("id")) for o in ops}) == len(ops)
        for o in ops:
            try: out.append(self.fitted(o, at, items, trail, back))
            except self.Bad as e:
                if not apart: raise
                stopped.append(e)
        if stopped and not out: raise stopped[0]
        some = f"{len(stopped)} of the {len(ops)} changed on the Mac first, so those were left out. The rest is saved." if len(stopped) > 1 else str(stopped[0]).replace("so the change from your phone was left out", "so that one was left out") + " The rest is saved." if stopped else ""
        return [{"op": "update", "id": k, "changes": c} for k, c in back.items()] + out, some

    def fitted(self, o, at, items, trail, back):
        o = dict(o); was, c = o.pop("was", None), o.get("changes")
        if was and not isinstance(was, dict): raise self.Bad("The planner couldn't read that change.")
        made = re.fullmatch(r"new/([\w-]{8,64})-(\d{1,3})", str(o.get("id")))  # a task the phone added itself and didn't hear the name of yet
        if made: o["id"] = dict(enumerate(self.v.seen.get(made[1], {}).get("ids", []))).get(int(made[2])) or o["id"]
        if o.get("id") not in items: o["id"] = self.v.names.get(o.get("id"), o.get("id"))
        item = items.get(o["id"])
        if was:
            if not item: raise self.Bad("That task was renamed or removed on the Mac, so the change from your phone was left out.")
            moves = trail.get(o["id"]) or [[0, {}]]
            if any(item[k] != v for k, v in moves[-1][1].items()): moves = [[0, {}]]  # changed since the tidy
            mine = self.undone.get(o["id"])  # the phone may not have seen its own undo yet, and that isn't a change on the Mac
            if mine and time.time() - mine["at"] < 86400 and not (o.get("op") == "finish" and item["repeat"]) and all((item.get(k) or "") == v for k, v in mine["now"].items()): moves = [*moves, [0, mine["before"]]]
            for k, v in was.items():
                if (item.get(k) or "") != (v or "") and not any(k in seen and seen[k] == (v or "") for _, seen in moves): raise self.Bad(f"“{item['title']}” changed on the Mac first, so the change from your phone was left out.")
            if isinstance(c, dict) and was.get("day", item["day"]) != item["day"] and not item["repeat"] and "day" not in c and {"time", "accepted"} & set(c): raise self.Bad(f"“{item['title']}” moved to another day before your phone reached the Mac, so the time you picked was left out.")
            if o.get("op") == "finish" and item["repeat"] and at and was.get("day", item["day"]) != item["day"]:  # finished before the tidy took it for missed, so its days go back
                for i in items.values():
                    if i["id"] != item["id"] and not (i["repeat"] == item["repeat"] == "Every 3 days" and item["project"] and (i["area"], i["project"]) == (item["area"], item["project"])): continue
                    t = trail.get(i["id"])
                    if not t or any(i[k] != v for k, v in t[-1][1].items()): continue
                    then = next(x for since, x in reversed(t) if since <= at.timestamp())
                    if then != t[-1][1]: back[i["id"]] = {k: v for k, v in then.items() if v != i[k]}
        if at:
            if o.get("op") == "finish": o.setdefault("done", at.date().isoformat()); o.setdefault("ended", at.strftime("%H:%M"))
            elif o.get("op") == "update" and isinstance(c, dict) and c.get("status") == "Done": o["changes"] = {"done": at.date().isoformat(), **c}
        return o

    def picture(self, b):
        prefs, zone = b.get("prefs"), b.get("zone", "")
        if not isinstance(prefs, dict) or not isinstance(zone, str): raise self.Bad("The planner couldn't read that.")
        with self.drawing: return drawn(self.copy(), prefs, zone)  # one at a time, to stay light on the Mac

    def undo(self, b):
        """Takes a change back. With its key that also works for one the Mac may not have heard of: if it still comes, it's left out."""
        key, token = b.get("key"), b.get("token")
        with self.lock:
            if isinstance(key, str) and re.fullmatch(r"[\w-]{8,64}", key):
                if key not in self.v.seen: self.v.leave_out(key); return {}
                token = self.v.seen[key]["undo"]
                if not token: return {}
            look = lambda: {i["id"]: {k: i.get(k) or "" for k in ("day", "time", "due", "status")} for i in self.v.items()}
            before = look(); self.v.take_back(token); now = look()
            fresh = {k: {"at": time.time(), "before": v, "now": now[k]} for k, v in before.items() if k in now and now[k] != v}
            if fresh:
                self.undone = {**{k: v for k, v in self.undone.items() if time.time() - v["at"] < 86400}, **fresh}
                try: self.keep()
                except OSError: pass  # the undo itself is saved
            if token == self.v.seen.get(key, {}).get("undo"): self.v.leave_out(key)  # asked again when the answer got lost, it's simply done
        self.wake()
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
                try:
                    with phone.lock: made, copy = time.time(), phone.copy()
                    body = json.dumps(copy, sort_keys=True).encode()
                except Exception as e: print("The phone's copy:", repr(e), flush=True); return self.out(500, {"error": "The Mac can't read your notes right now."})  # the phone keeps the copy it has
                tag = f'"{hashlib.blake2b(body, digest_size=12).hexdigest()}"'
                if self.headers.get("If-None-Match") == tag: return self.out(304, b"", {"ETag": tag})
                more = {"ETag": tag, "Vary": "Accept-Encoding", "Planner-Made": f"{made:.3f}"}  # the app and a widget can ask at once, and the older answer may come last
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
                except OSError as e: self.out(500, {"error": f"The note couldn't be saved: {e.strerror or type(e).__name__}."})
                except Exception as e: print("A change from the phone:", repr(e), flush=True); self.out(500, {"error": "Something went wrong in the planner."})
        server = ThreadingHTTPServer(("127.0.0.1", port), Door)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return server
