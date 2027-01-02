"""Planner: your plans from Obsidian plus the Mac's calendar, at http://127.0.0.1:8015. Only this Mac can open it.

Plans are saved as notes in "Open Work/Planner Items". Open Work items stay in "Open Work/Open Items".
Usage: python3 server.py [--vault FOLDER] [--port 8015] [--data FOLDER] [--helper PATH]
"""
import argparse, calendar, errno, gzip, hashlib, json, mimetypes, os, re, secrets, subprocess, threading, time, traceback, urllib.parse
from collections import OrderedDict, namedtuple
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from queue import Empty, Queue
from types import SimpleNamespace
from chats import ChatTodos
from voice import Voice
from colors import Colors
from gcal import Google
from handoff import Handoff
from notes import Bad, CLOCK, SESSION, closed, fields, joined, label, opened, real_date, real_time, said, session, sessions, split, sweep, there, with_fields, with_session, write, scalar
from notice import Notice
from organize import Organizer
from phone import PORT as PHONE_PORT, Phone
from school import School
from sections import CONFIG, Sections

HERE = Path(__file__).resolve().parent
HOME = Path.home()
AREAS = ["Classes", "Internships", "Tutoring", "Projects", "Lifestyle", "Personal"]
STATUS = {"plan": ["To do", "In progress", "Later", "Tentative", "Done"], "open": ["Needs me", "In progress", "Later", "Tentative", "Done"]}
REPEATS = ["", "Daily", "Every 3 days", "Weekdays", "Weekly", "Monthly"]
SIZES = {"Small": 30, "Medium": 90, "Big": 180}
FOLDERS = {"plan": "Open Work/Planner Items", "open": "Open Work/Open Items"}
TYPES = {"plan": "plan-item", "open": "open-item"}
PLAN_KEYS = ["title", "status", "area", "project", "day", "time", "accepted", "minutes", "due", "repeat", "done", "ended", "took", "took_by", "source", "chat", "next", "part_of"]
LOCK = threading.RLock()
SEEN = {"phone": 300, "web": 60}  # how many saved changes are remembered, so one that's sent again isn't made again
Act = namedtuple("Act", "old before new after st spot", defaults=(None, None))  # one change: the note's path and bytes before, and after

DEFAULTS = {"Classes": 90, "Internships": 45, "Tutoring": 30, "Projects": 60, "Lifestyle": 60, "Personal": 30}
words = lambda title: {w for w in re.findall(r"[a-z]{3,}", title.lower()) if w not in {"the", "and", "for", "with", "from", "that", "this", "into", "due"}}

def estimate(item, done):
    """How long a task without a length should take: the middle time of the finished cards most like it. Times he typed count before estimates."""
    mine, like = words(item["title"]), []
    for d, said in done:
        same, shared = d["area"] == item["area"] and d["project"] == item["project"], len(mine & said)
        if shared > 1 or (shared and same): like.append((shared + 2 * same, not d["tookGuess"], d["done"], d["took"]))
    if not like: return DEFAULTS[item["area"]]
    top = max(x[0] for x in like); like = sorted((x for x in like if x[0] >= top - 1), key=lambda x: x[1:3], reverse=True)
    if like[0][1]: like = [x for x in like if x[1]]
    times = sorted(x[3] for x in like[:7]); m = times[len(times) // 2]
    return min(1440, max(5, round(m / 5) * 5 if m < 60 else round(m / 15) * 15))


class Vault:
    def __init__(self, root, data=None):
        self.root, self.undo, self.data = Path(root), OrderedDict(), None
        self.notes, self.noting = {}, threading.Lock()  # path: (what the file looked like, what was read from it)
        self.held = {}      # folder: the folders in it, the last time it could be read
        self.unread = {}    # notes that are there but can't be read right now, and why
        self.binned = set()  # what was deleted in the planner, and not just gone from the folder
        self.seen, self.names = OrderedDict(), {}  # key: the answer to a change that was saved. A note's old name: its name now
        self.logging, self.stuck, self.written = False, [], 0
        if data: self.attach(data)

    def folder(self, kind): return self.root / FOLDERS[kind]

    def find(self, item_id):
        kind, _, name = str(item_id).partition("/")
        if kind not in FOLDERS or not name.endswith(".md") or "/" in name or name.startswith("."): raise Bad("That item isn't in the planner.")
        path = self.folder(kind) / name
        if not there(path) and item_id in self.names: path = self.folder(kind) / self.names[item_id].partition("/")[2]  # renamed here, and the sender hadn't heard
        if not there(path): raise Bad("That note was moved or deleted in Obsidian.")
        return kind, path

    def inside(self, *at):
        """The folders in one of the vault's folders. One that can't be read right now still holds what it did last time."""
        d = os.path.join(self.root, *at)
        try:
            with os.scandir(d) as found: self.held[d] = [f.name for f in found if not f.name.startswith(".") and f.is_dir()]
        except (FileNotFoundError, NotADirectoryError): return []
        except OSError: return self.held.get(d, [])
        return self.held[d]

    def courses(self):
        near = self.inside("School")
        return sorted(n for some in [near] + [self.inside("School", n) for n in near] for n in some if re.fullmatch(r"[A-Z]{2,8} \d+[A-Z]*", n))  # classes sit in a folder for each term

    def past(self):
        """Classes that are over. They stay on the School page, folded away."""
        over = set(self.inside("School", "Past Classes"))
        return [c for c in self.courses() if c in over]

    def lifestyle(self):
        return sorted(n for n in self.inside("Lifestyle") if n != "Chats")

    def projects(self):
        found = []
        for group in ("Software Projects", "Engineering Projects", "New Projects"):
            found += [n for n in self.inside(group) if n not in {"Side Projects", "Chats", "Cooling Laptop"}]  # the last one's tab is called Laptop Cooling Sleeve
        return sorted(found + ["Website and Resume"])  # its folder is Professional/Website

    def area(self, name): return self.areas()(name)

    def areas(self):
        """Tells which area a project is in. The folders are looked at once, however many projects are asked about."""
        known = {**{n: "Lifestyle" for n in self.lifestyle()}, **{n: "Classes" for n in self.courses() + ["School"]}}
        return lambda name: known.get(name) or {"Internships": "Internships", "Tutoring": "Tutoring", "Lifestyle": "Lifestyle"}.get(name, "Projects")

    def read(self, kind, path, area=None, today=None):
        """One note as the planner sees it, or None. An unchanged file isn't read again, and every caller gets its own copy."""
        name, st = str(path), os.stat(path)  # looked at before reading, so a change in between is noticed next time
        seen = (st.st_mtime_ns, st.st_size, st.st_ino, kind, today or date.today())  # the day too, for notes that say "Today"
        with self.noting: hit = self.notes.get(name)
        if not hit or hit[0] != seen:
            hit = (seen, self.parse(kind, Path(path), st))
            with self.noting: self.notes[name] = hit
        if hit[1] is None: return None
        item = dict(hit[1])  # every value is plain text or a number, so this is a full copy
        if kind == "open": item["area"] = (area or self.areas())(item["project"])  # it comes from which folders exist, so it's never remembered
        return item

    def parse(self, kind, path, st):
        text = opened(path.read_bytes(), "replace")[0]
        head, body = split(text)
        f = fields(head or "")
        if f.get("type", "").lower() != TYPES[kind]: return None
        plain = lambda k: re.sub(r"(?:^|\s)#.*", "", f.get(k, "")).strip()  # without a remark after it, as in “2027-01-05 # moved”
        one_of = lambda k, known: next((x for x in known if x.lower() == plain(k).lower()), "")
        project, size, status = label(f.get("project")), one_of("size", SIZES), one_of("status", STATUS[kind]) or STATUS[kind][0]
        day = {"today": date.today().isoformat(), "this week": "This week"}.get(plain("day").lower()) or real_date(plain("day"))  # the first version of the planner wrote “Today”
        time_, due, done = real_time(plain("time")), real_date(plain("due")), real_date(plain("done"))
        length = re.fullmatch(r"(\d{1,5})(?:\.0*)?(?: ?m(?:in(?:ute)?s?)?)?", plain("minutes"))
        odd = [k for k, got in (("day", day), ("time", time_), ("due", due)) if plain(k) and not got and plain(k).lower() not in ("not planned", "none")]
        return {
            "id": f"{kind}/{path.name}", "kind": kind, "title": f.get("title") or path.stem, "status": status,
            "area": (one_of("area", AREAS) or "Personal") if kind == "plan" else "",
            "project": project, "day": day, "time": time_, "minutes": min(1440, int(length[1])) if length else SIZES.get(size), "size": size,
            "due": due, "repeat": one_of("repeat", REPEATS), "monthDay": int(f["month_day"]) if re.fullmatch(r"29|30|31", f.get("month_day", "")) else None,
            "accepted": "yes" if plain("accepted").lower() == "yes" else "", "next": f.get("next", ""), "chat": f.get("chat", "") if re.match(r"(claude|codex|https):", f.get("chat", "")) else "",
            "notes": body.strip(), "path": str(path), "source": f.get("source", "") if kind == "plan" else "", "partOf": label(f.get("part_of")) if kind == "plan" else "",
            "done": done if kind == "plan" else (done or date.fromtimestamp(st.st_mtime).isoformat()) if status == "Done" else "",
            "took": int(f["took"]) if re.fullmatch(r"[1-9]\d{0,3}", f.get("took", "")) else None, "tookGuess": f.get("took_by") == "estimate", "guessed": False,
            "ended": real_time(plain("ended")) if status == "Done" else "", "log": sessions(body) if kind == "plan" and f.get("repeat") else [], "saved": int(st.st_mtime * 1000),
            "unclear": "; ".join(f"{k} is “{plain(k)[:40]}”" for k in odd),  # said on the page, so a date nobody can read isn't simply missing
        }

    def items(self):
        """Every task. When the folder itself can't be read this fails, so nobody takes that for an empty planner."""
        out, here, area, unread, today = [], set(), self.areas(), {}, date.today()
        for kind in FOLDERS:
            d = str(self.folder(kind))
            try: found = sorted(n for n in os.listdir(d) if n.endswith(".md") and not n.startswith("."))
            except FileNotFoundError:
                with self.noting: known = any(p.startswith(d + "/") for p in self.notes)
                if known or not (self.root / "Open Work").is_dir(): raise
                found = []  # no plan was ever made
            for n in found:
                path = os.path.join(d, n)
                try: item = self.read(kind, path, area, today)
                except FileNotFoundError: continue  # renamed or deleted this very moment
                except Exception as e: unread[f"{kind}/{n}"] = getattr(e, "strerror", None) or "It can't be read"; here.add(path); continue
                here.add(path)
                if item: out.append(item)
        self.unread = unread
        with self.noting:
            for gone in [p for p in self.notes if p not in here]: del self.notes[gone]
        left = {i["partOf"] for i in out if i["partOf"] and i["status"] != "Done"}
        for i in out: i["split"] = i["kind"] == "open" and i["status"] != "Done" and Path(i["path"]).stem in left  # its open steps stand in for it, and it comes back once they're all done
        done = [(i, words(i["title"])) for i in out if i["status"] == "Done" and i["took"]]
        for i in out:
            if not i["minutes"] and i["status"] != "Done": i["minutes"], i["guessed"] = estimate(i, done), True  # shown, never written into the note
        return out

    # ----- checks -----
    def clean(self, kind, c):
        allowed = {"plan": {"title", "status", "area", "project", "day", "time", "minutes", "due", "repeat", "notes", "next", "chat", "done", "ended", "took", "took_by", "part_of", "accepted"},
                   "open": {"status", "next", "day", "time", "size", "minutes", "due", "chat", "done", "ended", "took", "took_by", "accepted"}}[kind]
        out = {}
        for k, v in c.items():
            if k not in allowed: raise Bad(f"“{k}” can't be changed here.")
            v = "" if v is None else v
            if k == "minutes":
                if v != "" and not (isinstance(v, int) and 5 <= v <= 1440): raise Bad("Length has to be between 5 minutes and 24 hours.")
            elif k == "took":
                if v != "" and not (type(v) is int and 1 <= v <= 6000): raise Bad("Time taken has to be between 1 minute and 100 hours.")
            elif not isinstance(v, str): raise Bad(f"“{k}” has the wrong kind of value.")
            elif k == "accepted" and v not in ("", "yes"): raise Bad("A task is either accepted or it isn't.")
            elif k == "took_by" and v not in ("", "estimate"): raise Bad("Time taken is either yours or an estimate.")
            elif k in ("day", "due", "done") and v and not (k == "day" and v == "This week"):
                if real_date(v) != v: raise Bad("That isn't a real date.")
                if k == "done" and v > date.today().isoformat(): raise Bad("The finish date can't be in the future.")
            elif k in ("time", "ended") and v and not CLOCK.fullmatch(v): raise Bad("That isn't a real time.")
            elif k == "status" and v not in STATUS[kind]: raise Bad("That status isn't one the planner uses.")
            elif k == "area" and v not in AREAS: raise Bad("That area isn't one the planner uses.")
            elif k == "repeat" and v not in REPEATS: raise Bad("That repeat isn't one the planner uses.")
            elif k == "size" and v not in SIZES: raise Bad("Size is Small, Medium or Big.")
            elif k == "chat" and v and not re.fullmatch(r"claude://claude\.ai/epitaxy/local_[\w-]{8,60}", v): raise Bad("That isn't a link to a Claude chat.")
            elif k == "part_of":
                v = label(v.strip())
                if v and v not in {p.stem for p in self.folder("open").glob("*.md")}: raise Bad("The Open Work note this step belongs to isn't there.")
                v = v and f"[[{v}]]"
            elif k in ("title", "next", "project"):
                v = " ".join(v.split())[:300]
                if k == "title" and not v: raise Bad("Give it a name first.")
            elif k == "notes" and len(v) > 50000: raise Bad("Those notes are too long to save here.")
            out[k] = v
        return out

    def link(self, name):
        """Links a class or project page so the note shows up in Obsidian's graph."""
        if not name: return ""
        if name in self.courses(): return f"[[{name}]]"
        if name in self.projects() + self.lifestyle(): return f"[[{name} Workspace|{name}]]" if any(any(self.root.glob(at)) for at in (f"*/{name}/{name} Workspace.md", f"Professional/*/{name} Workspace.md")) else name
        return re.sub(r"[\[\]|]", "", name)

    def free_name(self, title, current=None):
        """A file name for this title that no other file has, also when it only differs in capitals or in how an accent is stored."""
        base = re.sub(r"\s+", " ", re.sub(r'[\\/:*?"<>|#^\[\]\x00-\x1f\x7f]', " ", title)).strip(" .")[:90]
        while len(base.encode()) > 200: base = base[:-1]  # a Mac's file names are counted in bytes
        base = base.strip() or "Plan"
        n, path = 1, self.folder("plan") / f"{base}.md"
        while os.path.lexists(path) and not (current and os.path.samefile(path, current)): n += 1; path = self.folder("plan") / f"{base} {n}.md"
        return path

    # ----- changes, each one returns what it did as an Act -----
    def create(self, op, source=""):
        c = self.clean("plan", op.get("fields", {}))
        if not c.get("title"): raise Bad("Give it a name first.")
        self.settle("plan", c, {})
        self.check_accepted(c, {})
        path = self.free_name(c["title"])
        lines = [f"type: {TYPES['plan']}\n"]
        for k in PLAN_KEYS:
            v = c.get(k, {"status": "To do", "area": "Personal"}.get(k, ""))
            if k == "title" and v == path.stem: continue
            if k == "done":
                if c.get("status") == "Done": lines.append(f"done: {c.get('done') or date.today().isoformat()}\n")
                continue
            if k in ("chat", "ended", "took", "took_by", "next", "part_of", "accepted") and not v: continue
            if k == "source":
                if source: lines.append(f"source: {source}\n")
                continue
            lines.append(f"{k}:{scalar(k, self.link(v) if k == 'project' else v)}\n")
        notes = c.get("notes", "").replace("\r\n", "\n").strip()
        return self.save(Act(None, None, path, closed("---\n" + "".join(lines) + "---\n" + (f"\n{notes}\n" if notes else ""))))

    def settle(self, kind, c, has):
        """A tentative task is never on the calendar. Giving a waiting task a day is a decision to do it."""
        if "status" not in c and c.get("day") and has.get("status") in ("Later", "Tentative") and re.match(r"\d{4}-", c["day"]): c["status"] = STATUS[kind][0]
        if c.get("status", has.get("status")) == "Tentative": c.update({k: "" for k in ("day", "time", "accepted") if c.get(k) or has.get(k)})

    def check_accepted(self, c, has):
        """Only a task with a day and a time can be accepted onto the calendar. Without them it goes back to being a plan."""
        ready = re.match(r"\d{4}-", c.get("day", has.get("day", ""))) and c.get("time", has.get("time", ""))
        if c.get("accepted") and not ready: raise Bad("Pick a day and a time first, then accept it.")
        if has.get("accepted") and not ready: c["accepted"] = ""

    def update(self, op, source=None):
        kind, path = self.find(op.get("id"))
        st, before = path.stat(), path.read_bytes()
        (text, end), c = opened(before), self.clean(kind, op.get("changes", {}))
        target = path
        if "notes" in c:
            notes = c.pop("notes").replace("\r\n", "\n").strip(); head, body = split(text)
            if "notesWere" in op and op["notesWere"].replace("\r\n", "\n").strip() != opened(body.encode("utf-8", "surrogateescape"), "replace")[0].replace("\r\n", "\n").strip(): raise Bad("These notes were changed in Obsidian while you had them open. Close this and open it again.")
            if head is not None: text = joined(text, head, f"\n{notes}\n" if notes else "")
        if "title" in c:
            title = c.pop("title")
            target = self.free_name(title, path)
            if target.stem != title or "title" in fields(split(text)[0] or ""): c["title"] = "" if target.stem == title else title
        if "project" in c: c["project"] = self.link(c["project"])
        has, picked = fields(split(text)[0] or ""), bool(c.get("done") or c.get("ended"))
        self.settle(kind, c, has)
        if kind == "open" and c.get("day") == "": c["day"] = "Not planned"
        if "status" in c: c["done"] = (c.get("done") or date.today().isoformat()) if c["status"] == "Done" else ""; c["ended"] = c.get("ended", "") if c["status"] == "Done" else ""
        elif c.get("ended") and kind == "open" and not has.get("done"): c["done"] = self.read(kind, path)["done"]  # a time needs its day next to it
        self.check_accepted(c, has)
        if "month_day" in has and {"day", "repeat"} & set(c): c["month_day"] = None  # he picked another day, so that's the one it repeats on now
        if "took" in c: c.setdefault("took_by", "")  # a time typed into the planner is his own, not an estimate
        if kind == "open" and "minutes" in c and "size" not in c and c["minutes"]: c["size"] = "Small" if c["minutes"] <= 45 else "Medium" if c["minutes"] <= 150 else "Big"  # Obsidian's Open Work page shows the size
        elif kind == "open" and "size" in c and "minutes" not in c: c["minutes"] = ""
        for k in ("ended", "took", "took_by", "minutes", "accepted") + (("done",) if kind == "open" and "status" in c and not picked else ()):
            if k in c and k not in has and (not c[k] or k == "done"): del c[k]  # no empty lines. An Open Work note's own file date is its finish date unless he picks another
        if source is not None: c["source"] = source
        data = closed(with_fields(text, c), end)
        if data == before and target == path: return Act(path, before, path, before, st)
        planned = kind == "open" and not set(c) - {"day", "time", "accepted", "size", "minutes", "ended", "took", "took_by", "done"}
        return self.save(Act(path, before, target, data, st), (st.st_atime, st.st_mtime + 1) if planned else None)  # planning a day isn't progress, so "Going stale" stays honest

    def finish(self, op):
        """Done means it just ended, unless `ended` says when. A repeating plan keeps a line about it and moves on to its next day."""
        kind, path = self.find(op.get("id"))
        st, before, item, now = path.stat(), path.read_bytes(), self.read(kind, path), datetime.now()
        if not item: raise Bad("That note isn't a task any more.")
        if item["status"] == "Done": return Act(path, before, path, before, st)  # finished already, and that time stays
        c = self.clean(kind, {"done": op.get("done") or now.date().isoformat(), "ended": op.get("ended") or now.strftime("%H:%M"), **({"took": op["took"]} if op.get("took") else {})})
        if kind == "open" or not item["repeat"]: return self.update({"id": op["id"], "changes": {"status": "Done", **c}})
        was = real_date(op.get("day") or "") or item["day"]
        start = date.fromisoformat(was) if re.match(r"\d", was) else now.date()
        new = following(start, item["repeat"], item["monthDay"], f"{c['done']} {c['ended']}", now.date())
        f = {"day": new.isoformat()}
        if item["status"] != STATUS[kind][0]: f["status"] = STATUS[kind][0]  # the next round hasn't been started
        if item["due"]: f["due"] = (date.fromisoformat(item["due"]) + (new - start)).isoformat()
        text, end = opened(before); head, body = split(text)
        month = (item["monthDay"] or start.day) if item["repeat"] == "Monthly" else 0
        if month > new.day: f["month_day"] = month  # the 31st is still the 31st after a shorter month
        text = joined(text, head, with_session(body, session(c["done"], c["ended"], c.get("took") or item["minutes"] or 30)))
        return self.save(Act(path, before, path, closed(with_fields(text, {**f, "done": c["done"]}), end), st))

    def session(self, op):
        """Corrects when a finished round of a repeating plan ended, or how long it took."""
        kind, path = self.find(op.get("id"))
        st, before, was = path.stat(), path.read_bytes(), op.get("was") or {}
        c = self.clean("plan", {k: op.get(k) for k in ("done", "ended", "took") if op.get(k)})
        text, end = opened(before); head, body = split(text)
        old = next((m for m in SESSION.finditer(body) if m[1] == was.get("done") and m[3] == (CLOCK.fullmatch(str(was.get("ended"))) and said(was["ended"]))), None)
        if kind != "plan" or head is None or not old: raise Bad("That one was changed in Obsidian since, so it was left as it is.")
        now = {**sessions(old[0])[0], **c}
        text = joined(text, head, body[:old.start()] + session(now["done"], now["ended"], now["took"]) + body[old.end():])
        return self.save(Act(path, before, path, closed(with_fields(text, {"done": max(x["done"] for x in sessions(split(text)[1]))}), end), st))

    def delete(self, op):
        kind, path = self.find(op.get("id"))
        if kind != "plan": raise Bad("Open Work notes can only be deleted in Obsidian.")
        trash = self.root / ".trash"  # Obsidian's own trash folder, so a deleted plan can be found again
        trash.mkdir(exist_ok=True)
        spot = trash / path.name
        while os.path.lexists(spot): spot = trash / f"{path.stem} {secrets.token_hex(2)}.md"
        st = path.stat()
        self.binned.add(self.key(path))
        return self.save(Act(path, path.read_bytes(), None, None, st, spot))

    def change(self, ops, key="", most=1000, skip=False, more={}):
        """Makes every step of a change, or none of them. One with a `key` is made once, however often it arrives. `skip` leaves out the steps that can't be made. `more` goes into the answer."""
        if not isinstance(ops, list) or not 0 < len(ops) <= most: raise Bad("Nothing to save.")
        with LOCK:
            if key and key in self.seen: return self.seen[key]
            if self.stuck: self.reverse([])
            done, self.logging = [], bool(key) or len(ops) > 1
            try:
                for op in ops:
                    act = {"create": self.create, "update": self.update, "finish": self.finish, "session": self.session, "delete": self.delete}.get(op.get("op"))
                    try:
                        if not act: raise Bad("The planner doesn't know that change.")
                        if op.get("was") and act != self.session: self.check(op)
                        done.append(act(op))
                    except (Bad, OSError):
                        if not skip: raise
                token = secrets.token_hex(8)
                answer = {"undo": token, "ids": [self.key(d.new) if d.new else None for d in done], **more}
                if self.logging: self.write_down({"key": key, "answer": answer} if key else {"end": 1})
            except BaseException:
                self.reverse(done)
                if self.logging and not self.stuck: self.write_down({"end": 1}, must=False)
                raise
            finally: self.logging = False
            if key: self.seen[key] = answer
            if len(self.seen) > 2 * sum(SEEN.values()) or self.written > 2e6: self.forget()
            self.undo[token] = done
            while len(self.undo) > 60: self.undo.popitem(last=False)
            self.told({self.key(d.old): self.key(d.new) for d in done if d.old and d.new and d.old != d.new})
        return answer

    def check(self, op):
        """Stops a change to a task that isn't the way the sender saw it."""
        if not isinstance(op["was"], dict): raise Bad("The planner couldn't read that change.")
        item = self.read(*self.find(op.get("id")))
        if item and any((item.get(k) or "") != (v or "") for k, v in op["was"].items()): raise Bad(f"“{item['title']}” was changed somewhere else first, so it was left as it is.")

    def save(self, act, touch=None):
        """Makes one change on the disk. A change with more steps, or one that may be sent twice, is written down first, so it can be put right if it's cut off halfway."""
        if act.old:
            now = os.stat(act.old)
            if (now.st_mtime_ns, now.st_size, now.st_ino) != (act.st.st_mtime_ns, act.st.st_size, act.st.st_ino): raise Bad("That note is being changed in Obsidian right now. Try again in a moment.")
        if self.logging: self.write_down({"acts": [self.packed(act)]})
        try:
            if not act.new: os.rename(act.old, act.spot)
            else:
                if act.old and act.old != act.new: os.rename(act.old, act.new); self.follow(act.old, act.new)  # first its new name, so there are never two of it
                if act.after != act.before: write(act.new, act.after, act.st)
                if touch: os.utime(act.new, touch)
                if not act.old: self.follow(None, act.new)
        except BaseException: self.put_back(act); raise
        return act

    def put_back(self, act):
        """Undoes one change, as far as the files are still the way it left them."""
        old, before, new, after, st, spot = act
        if new:
            if not there(new):
                if old and old != new and there(old):  # cut off after the old name was back, or before anything happened
                    found = old.read_bytes()
                    if found == after: write(old, before, st)
                    if found in (before, after): os.utime(old, ns=(st.st_atime_ns, st.st_mtime_ns))
                return
            found = new.read_bytes()
            if found not in (before, after): return  # changed since, and that counts more
            if not old: new.unlink(); return
            if old != new:
                if there(old): return
                os.rename(new, old); self.follow(new, old)
        elif there(old): return
        elif spot and there(spot) and spot.read_bytes() == before: os.rename(spot, old); found = before
        else: found = None
        if found != before: write(old, before, st)
        if st: os.utime(old, ns=(st.st_atime_ns, st.st_mtime_ns))

    def reverse(self, done):
        """Undoes these changes, the last one first. What can't be put back right now, because the disk is full for example, is tried again before the next change."""
        todo, self.stuck = [*self.stuck, *done], []
        for act in reversed(todo):
            try: self.put_back(act)
            except OSError: self.stuck.insert(0, act)

    def take_back(self, token):
        with LOCK:
            done = self.undo.get(token)
            if done is None: raise Bad("It's too late to undo that here.")
            left, back = {}, {}  # how each file should look if nobody changed anything since, and how it looked before
            for d in done:
                if d.old: left[d.old] = None
                if d.new: left[d.new] = d.after
            for d in reversed(done):
                if d.new: back[d.new] = None
                if d.old: back[d.old] = d.before
            if all((path.read_bytes() if there(path) else None) == data for path, data in back.items()): return self.taken_back(token)  # the planner stopped right after the undo
            for path, data in left.items():
                if data is None and there(path): raise Bad("A note with that name is there again, so nothing was undone.")
                if data is not None and not (there(path) and path.read_bytes() == data): raise Bad("That note changed since, so it was left as it is.")
            self.logging = len(done) > 1
            try:
                if self.logging: self.write_down({"acts": [self.packed(d) for d in done]})  # an undo that's cut off halfway is finished at the next start
                self.reverse(done)
            finally: self.logging = False
            if self.stuck: raise OSError(errno.EIO, "the disk didn't take it")
            self.taken_back(token)
            self.told({self.key(d.new): self.key(d.old) for d in reversed(done) if d.old and d.new and d.old != d.new})

    def taken_back(self, token): self.undo.pop(token, None); self.write_down({"undone": token}, must=False)

    # ----- what's being saved, in the planner's own folder, so nothing is lost or made twice when the planner or the Mac stops halfway -----
    def attach(self, data):
        """Keeps that list here from now on. First it puts right what was cut off last time."""
        data = Path(data); data.mkdir(parents=True, exist_ok=True)
        with LOCK:
            try: old = json.loads((data / "phone-seen.json").read_text())  # where this was kept before
            except (OSError, ValueError): old = {}
            self.seen, half = OrderedDict(old if isinstance(old, dict) else {}), []
            try: lines = (data / "saving.jsonl").read_bytes().split(b"\n")
            except FileNotFoundError: lines = []
            for line in lines:
                try: x = json.loads(line)
                except ValueError: continue  # empty, or cut off before its change began
                if "acts" in x: half += map(self.unpacked, x["acts"])
                elif "moved" in x: self.rename(*x["moved"])
                else:
                    if x.get("key"):
                        self.seen[x["key"]] = x["answer"]
                        if half and x["answer"].get("undo"): self.undo[x["answer"]["undo"]] = half  # so it can still be undone
                    self.undo.pop(x.get("undone"), None); half = []
            while len(self.undo) > 60: self.undo.popitem(last=False)
            self.data = data
            self.reverse(half)
            self.forget()
        for d in [*(self.folder(k) for k in FOLDERS), data]: sweep(d)

    def leave_out(self, key):
        """Takes a change as saved before it came, so it isn't made when it still does."""
        self.seen[key] = {"undo": "", "ids": []}
        self.write_down({"key": key, "answer": self.seen[key]})

    def write_down(self, x, must=True):
        if not self.data: return
        try:
            with open(self.data / "saving.jsonl", "ab", buffering=0) as f:
                start, line = f.tell(), json.dumps(x).encode() + b"\n"
                try:
                    if f.write(line) != len(line): raise OSError(errno.ENOSPC, os.strerror(errno.ENOSPC))
                except OSError: f.truncate(start); raise
                self.written = f.tell()
        except OSError:
            if must: raise

    def forget(self):
        """Starts the list again with only the newest changes."""
        for web, most in ((False, SEEN["phone"]), (True, SEEN["web"])):
            for k in [k for k in self.seen if k.startswith("web-") == web][:-most]: del self.seen[k]
        undo, room = {}, 1e6  # how to undo the newest ones, as far as they fit
        for token, done in reversed(self.undo.items()):
            undo[token] = json.dumps({"acts": [self.packed(a) for a in done]}) + "\n"; room -= len(undo[token])
            if room < 0: del undo[token]; break
        lines = [json.dumps({"moved": m}) + "\n" for m in self.names.items()] + [undo.get(a.get("undo"), "") + json.dumps({"key": k, "answer": a}) + "\n" for k, a in self.seen.items()] + [json.dumps({"acts": [self.packed(a)]}) + "\n" for a in self.stuck]
        try:
            if self.data: write(self.data / "saving.jsonl", "".join(lines).encode()); self.written = 0
        except OSError: pass  # the longer one is still right

    def packed(self, act): return [*(p and os.path.relpath(p, self.root) for p in (act.old, act.new, act.spot)), *(b and b.decode("latin-1") for b in (act.before, act.after)), act.st and [act.st.st_mode, act.st.st_atime_ns, act.st.st_mtime_ns]]

    def unpacked(self, a):
        old, new, spot = (p and self.root / p for p in a[:3]); before, after = (b and b.encode("latin-1") for b in a[3:5])
        return Act(old, before, new, after, a[5] and SimpleNamespace(st_mode=a[5][0], st_atime_ns=a[5][1], st_mtime_ns=a[5][2]), spot)

    def rename(self, old, new):
        """Remembers a note's new name, for a change that still uses the old one, like from a phone that was offline."""
        self.names.pop(new, None)
        if old:
            self.names.update({k: new for k, v in self.names.items() if v == old}); self.names[old] = new
            while len(self.names) > 300: del self.names[next(iter(self.names))]

    def follow(self, old, new):
        old, new = old and self.key(old), self.key(new)
        if old or new in self.names: self.rename(old, new); self.write_down({"moved": [old, new]}, must=False)

    def key(self, path): return f"{self.kind_of(path)}/{path.name}"

    def kind_of(self, path): return next(k for k in FOLDERS if path.parent == self.folder(k))

    def renamed(self, moved): pass

    def told(self, moved):
        """Lets the rest of the planner know about new names, like the boards and Google. The notes are saved by now, so this can't stop anything."""
        try:
            if moved: self.renamed(moved)
        except Exception as e: print("A new name couldn't be passed on:", repr(e), flush=True)


def following(start, repeat, monthday, ended, today):
    """The next day of a repeating plan that was just finished. Until 4 in the morning that still counts for the evening before, so a late night doesn't skip a day."""
    end = (datetime.strptime(ended, "%Y-%m-%d %H:%M") - timedelta(hours=4)).date()
    new = step(start, repeat, monthday or start.day)
    while new <= end or new < today: new = step(new, repeat, monthday or start.day)
    return new

def step(d, repeat, monthday):
    if repeat in ("Daily", "Every 3 days"): return d + timedelta(1 if repeat == "Daily" else 3)
    if repeat == "Weekdays":
        d += timedelta(1)
        while d.weekday() > 4: d += timedelta(1)
        return d
    if repeat == "Weekly": return d + timedelta(7)
    y, m = (d.year + 1, 1) if d.month == 12 else (d.year, d.month + 1)
    return date(y, m, min(monthday, calendar.monthrange(y, m)[1]))


# ---------- the Mac's built-in model, kept loaded in a helper ----------
class Model:
    def __init__(self, helper): self.helper, self.child, self.answers, self.lock = Path(helper), None, None, threading.Lock()

    def start(self):
        if self.child and self.child.poll() is None: return
        if not self.helper.exists(): raise OSError("helper missing")
        self.child = subprocess.Popen([str(self.helper), "--model"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, bufsize=1)
        self.answers = Queue()
        threading.Thread(target=lambda out, q: [q.put(l) for l in out], args=(self.child.stdout, self.answers), daemon=True).start()

    def rank(self, task):
        """How much a task matters, from 1 to 5. None when the model isn't there."""
        if not self.helper.exists(): return None
        found = self.ask(task[:300], "", 20, "rank")
        return found[0]["importance"] if found and found[0].get("importance") in range(1, 6) else 3 if self.child else None

    def ask(self, text, about, wait=75, do="sort"):
        with self.lock:
            try:
                self.start()
                key = secrets.token_hex(4)
                self.child.stdin.write(json.dumps({"key": key, "text": text, "about": about, "do": do}) + "\n"); self.child.stdin.flush()
                end = time.time() + wait
                while True:
                    reply = json.loads(self.answers.get(timeout=max(0.1, end - time.time())))
                    if reply.get("key") == key: break
                return reply.get("items") or None
            except (OSError, ValueError, Empty, AttributeError):
                if self.child: self.child.kill(); self.child = None
                return None


# ---------- web ----------
SMALLEST, ZIPPED = 4096, {}  # shorter answers aren't worth squeezing. name: (version, squeezed bytes), so each version is squeezed once

def takes_gzip(header):
    for part in (header or "").lower().split(","):
        name, _, q = part.partition(";")
        if name.strip() == "gzip": return not re.fullmatch(r"\s*q=0(\.0*)?\s*", q)
    return False

def squeezed(name, version, body, hard=5):
    hit = ZIPPED.get(name)
    if not hit or hit[0] != version: hit = ZIPPED[name] = (version, gzip.compress(body(), hard))
    return hit[1]

class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass

    def out(self, code, body, kind="application/json; charset=utf-8", cache="no-store", more={}):
        body = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(code)
        about = {} if code == 304 else {"Content-Type": kind, "Content-Length": len(body)}  # "you already have it" comes with no body
        for k, v in {**about, **more, "Cache-Control": cache, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
                     "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-ancestors 'none'"}.items(): self.send_header(k, str(v))
        self.end_headers(); self.wfile.write(b"" if code == 304 else body)

    def send_state(self):
        """The whole page's data. The browser asks each time whether its copy is still right, and fetch() gets a normal 200 either way."""
        body = json.dumps(state()).encode()
        tag, small = hashlib.blake2b(body, digest_size=12).hexdigest(), len(body) <= SMALLEST
        zipped = not small and takes_gzip(self.headers.get("Accept-Encoding"))
        etag = f'"{tag}-gz"' if zipped else f'"{tag}"'
        more = {"ETag": etag, "Vary": "Accept-Encoding"}
        if etag in [t.strip().replace("W/", "", 1) for t in self.headers.get("If-None-Match", "").split(",")]: return self.out(304, b"", cache="no-cache", more=more)
        if zipped: body, more["Content-Encoding"] = squeezed("/api/state", tag, lambda: body, 1), "gzip"
        self.out(200, body, cache="no-cache", more=more)

    def local(self):  # stops other websites from reading or changing notes
        hosts, origin = {f"127.0.0.1:{A.port}", f"localhost:{A.port}"}, self.headers.get("Origin")
        return self.headers.get("Host") in hosts and (origin is None or origin in {"http://" + h for h in hosts})

    def do_GET(self):
        if not self.local(): return self.out(403, {})
        path = urllib.parse.unquote(self.path.split("?")[0])
        if path == "/api/ping": return self.out(200, {"planner": 2})
        if path == "/api/state":
            try: return self.send_state()
            except OSError as e: return self.out(500, {"error": f"Your notes can't be read right now: {reason(e)}. Nothing was lost."})  # an empty planner would look as if it all was
            except Exception: traceback.print_exc(); return self.out(500, {"error": "Something went wrong in the planner. It's in its log."})
        root = HERE / "dist"
        f = (root / path.lstrip("/")).resolve() if path != "/" else root / "index.html"
        if root.resolve() not in f.resolve().parents or not f.is_file(): return self.out(404, {})
        kind = {".js": "text/javascript", ".woff2": "font/woff2", ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8"}.get(f.suffix) or mimetypes.guess_type(f.name)[0] or "application/octet-stream"
        body, more, st = None, {}, f.stat()
        if f.suffix in (".js", ".css", ".html") and st.st_size > SMALLEST:
            more["Vary"] = "Accept-Encoding"
            if takes_gzip(self.headers.get("Accept-Encoding")): body, more["Content-Encoding"] = squeezed(str(f), (st.st_mtime_ns, st.st_size), f.read_bytes), "gzip"
        self.out(200, f.read_bytes() if body is None else body, kind, "max-age=31536000, immutable" if "/assets/" in path else "no-store", more)

    def do_POST(self):
        size = int(self.headers.get("Content-Length") or 0)
        if not self.local() or self.headers.get("Content-Type") != "application/json" or size > 400000:
            self.close_connection = True; return self.out(403, {})
        try:
            b = json.loads(self.rfile.read(size))
            if self.path == "/api/change":
                key = str(b.get("key") or "")
                if key and not re.fullmatch(r"web-[\w-]{8,60}", key): raise Bad("The planner couldn't read that change.")
                r = V.change(b.get("ops"), key); G.wake.set()
            elif self.path == "/api/undo": V.take_back(b.get("token")); r = {}; G.wake.set()
            elif self.path == "/api/sort": r = sort_text(str(b.get("text", ""))[:4000])
            elif self.path == "/api/voice": r = S.do(b)
            elif self.path == "/api/settings": r = save_settings(b); G.wake.set()
            elif self.path == "/api/event": r = G.edit(b)
            elif self.path == "/api/order": r = save_order(b)
            elif self.path == "/api/send": r = {"send": H.send, "send all": H.send_all, "stop": H.stop}[b.get("do")](b); G.wake.set()
            elif self.path == "/api/notice": r = N.answer(b); G.wake.set()
            elif self.path == "/api/open": r = open_file(b)
            elif self.path == "/api/school": X.do(b); r = X.state()
            else: return self.out(404, {})
            self.out(200, r)
        except Bad as e: self.out(400, {"error": str(e)})
        except (ValueError, TypeError, AttributeError, KeyError) as e: self.out(400, {"error": str(e) if self.path == "/api/school" and type(e) is ValueError else "The planner couldn't read that change."})
        except OSError as e: self.out(500, {"error": f"{reason(e)}." if self.path == "/api/event" and not e.errno else f"The note couldn't be saved: {reason(e)}."})
        except Exception: traceback.print_exc(); self.out(500, {"error": "Something went wrong in the planner. It's in its log."})


def reason(e): return e.strerror or type(e).__name__

DOCUMENTS = {".pdf", ".txt", ".md", ".rtf", ".csv", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".pages", ".numbers", ".key", ".png", ".jpg", ".jpeg", ".heic", ".gif", ".epub"}

def linked_file(vault, b):
    """The file a note links to. Only a document that this note really links, so nothing else on the Mac can be opened from here."""
    _, path = vault.find(b.get("id"))
    link, text = str(b.get("link", "")), path.read_bytes().decode("utf-8", "replace")
    if not link.startswith("file:///") or f"]({link})" not in text: raise Bad("That note doesn't link this file.")
    f = Path(urllib.parse.unquote(urllib.parse.urlsplit(link).path)).resolve()
    if f.suffix.lower() not in DOCUMENTS: raise Bad("The planner only opens documents and pictures.")
    if not f.exists(): raise Bad(f"{f.name} was moved or deleted.")
    return f

def open_file(b):
    if subprocess.run(["/usr/bin/open", str(linked_file(V, b))], capture_output=True, timeout=20).returncode: raise Bad("The Mac couldn't open that file.")
    return {}

def notes_folder(asked, data, usual=HOME / "Planner Notes"):
    """Where the notes are: the folder that was asked for, or the one in setup.json. The very first start makes one.
    A folder that should be there and isn't is never made again, because an empty one would look like every task was deleted."""
    setup = data / "setup.json"
    try: said = json.loads(setup.read_text()).get("notes", "") if setup.exists() else ""
    except (OSError, ValueError, AttributeError) as e: raise SystemExit(f"{setup} can't be read ({e}). Fix it or run setup.sh again.")
    folder = Path(asked or said or usual).expanduser()
    if (folder / "Open Work").is_dir(): return folder
    used = any((data / n).exists() for n in ("google.json", "saving.jsonl", "order.json", "organized.json"))
    if asked or said or used: raise SystemExit(f"Can't find your notes at {folder}. Put the folder back, or run setup.sh --notes with the right one.")
    new_notes(folder)
    write(setup, json.dumps({"notes": str(folder)}, indent=1).encode())
    return folder

def new_notes(folder):
    for f in (*FOLDERS.values(), "Software Projects", "Engineering Projects", "Professional"): (folder / f).mkdir(parents=True, exist_ok=True)

def canvas_host(text):
    host = re.sub(r"^https?://", "", text.strip().lower()).split("/")[0]
    if host and not re.fullmatch(r"[a-z0-9-]+(\.[a-z0-9-]+)+", host): raise Bad("That isn't a Canvas address. It looks like canvas.yourschool.edu.")
    return f"https://{host}" if host else ""

def installed():
    """The optional parts this Mac has. The page leaves out the buttons of the others."""
    def app(name): return any((f / name).exists() for f in (Path("/Applications"), HOME / "Applications"))
    return {"app": A.helper.exists(), "voice": S.ready(), "swoop": A.door.exists() or app("Swoop.app"), "claude": app("Claude.app"), "obsidian": app("Obsidian.app"), "canvas": bool(X.sites["canvas"])}

def load(name, default):
    try: return json.loads((A.data / name).read_text())
    except (OSError, ValueError): return default

def save_settings(b):
    with LOCK: return settings_with(b)

def settings_with(b):
    s = load("settings.json", {})
    if "dayStart" in b or "dayEnd" in b:
        a, z = int(b.get("dayStart", s.get("dayStart", 8))), int(b.get("dayEnd", s.get("dayEnd", 23)))  # one sent alone leaves the other as it is
        if not 0 <= a < z <= 24: raise Bad("The day has to start before it ends.")
        s["dayStart"], s["dayEnd"] = a, z
    if isinstance(b.get("calendars"), dict):
        s["calendars"] = {**s.get("calendars", {}), **{str(k): {"show": bool(v.get("show")), "busy": bool(v.get("busy"))} for k, v in b["calendars"].items()}}
    if "colors" in b:
        wrong = HUES.pick(b["colors"])
        if wrong: raise Bad(wrong)
    if isinstance(b.get("pages"), dict): s["pages"] = {**s.get("pages", {}), **{str(k)[:30]: bool(v) for k, v in list(b["pages"].items())[:20]}}  # False for a page that stays hidden
    if isinstance(b.get("canvas"), str):
        s["canvas"] = X.sites["canvas"] = canvas_host(b["canvas"])
    if isinstance(b.get("google"), str): s["google"] = b["google"][:200]  # the calendar plans are copied to, "" for the usual one, or "off"
    write(A.data / "settings.json", json.dumps(s, indent=1).encode())
    return s

def save_order(b):
    """Where cards sit in a board's columns. It isn't written in the notes, because it means nothing outside the planner."""
    ids = b.get("ids")
    if not isinstance(b.get("column"), str) or len(b["column"]) > 120 or not isinstance(ids, list) or len(ids) > 2000 or not all(isinstance(i, str) and len(i) < 300 for i in ids): raise Bad("The planner couldn't read that order.")
    with LOCK: write(A.data / "order.json", json.dumps({**load("order.json", {}), b["column"]: ids}, indent=1).encode())
    return {}

def keep_order(moved):
    """A renamed plan keeps its place on the boards."""
    old = load("order.json", {})
    new = {k: [moved.get(i, i) for i in ids] for k, ids in old.items()}
    if new != old: write(A.data / "order.json", json.dumps(new, indent=1).encode())
    G.renamed(moved); H.renamed(moved); O.renamed(moved)

def students(cal):
    return sorted({m[1] for e in cal.get("events", []) for m in [re.fullmatch(r"([A-Z][a-z]+) [Tt]utoring", e.get("title", ""))] if m})

def names(cal):
    return {"courses": V.courses(), "past": V.past(), "lifestyle": V.lifestyle(), "projects": sorted(set(V.projects()) | {t["project"] for t in T.tabs() if t["project"] and t["group"] not in ("rest", "lifestyle")}), "students": students(cal)}

def colors(items, tabs, named, calendars):
    """Everything that has a color of its own. The busiest projects choose first, so they look the least alike."""
    busy = {}
    for i in items:
        name = (i["project"] or "Classes") if i["area"] == "Classes" else i["tab"] or i["area"]
        busy[name] = busy.get(name, 0) + (i["status"] != "Done")
    rest = [t["name"] for t in tabs] + named["courses"] + named["past"] + ["Classes", "Other events"]
    cals = {c["title"]: c.get("color", "") for c in calendars if "@" not in c["title"]}
    return HUES.of(sorted(busy, key=lambda n: (-busy[n], n)) + rest + list(cals), cals)

def state():
    with LOCK: return whole()  # never while a change is halfway

def whole():
    cal = load("calendar.json", {"status": "missing", "calendars": [], "events": []})
    items = V.items()
    cal = {**cal, "events": G.others(cal.get("events", []), items)}
    tabs = T.tabs({i["project"] for i in items if i["area"] != "Classes"}); own = {t["name"] for t in tabs}
    named = names(cal)
    unread = [{"id": k, "why": why} for k, why in V.unread.items()] + [{"id": i["id"], "why": i["unclear"]} for i in items if i["unclear"]]
    items = [i for i in items if not i["split"]]
    for i in items: i["tab"], i["matters"] = T.of(i, own), O.weight(i)
    return {"items": items, "unread": unread, "colors": colors(items, tabs, named, cal["calendars"]), "tabs": tabs, "chats": T.talks(), "sent": H.state(items), "order": load("order.json", {}), "school": X.state(), "google": G.state(cal["calendars"]), "organized": O.state(), "noticed": N.state(items), "calendar": cal, "settings": {"dayStart": 8, "dayEnd": 23, "calendars": {}, "google": "", **load("settings.json", {})}, "names": named, "vault": V.root.name, "has": installed()}

def sort_text(text):
    text = text.strip()
    if not text: raise Bad("Type a plan first.")
    n = names(load("calendar.json", {}))
    about = f"Classes: {', '.join(n['courses'])}. Tutoring students: {', '.join(n['students'])}. Projects: {', '.join(n['projects'])}. Lifestyle: {', '.join(n['lifestyle']) or 'Gym'}."
    found = M.ask(text, about)
    if found: return {"by": "model", "items": found}
    parts = [p.strip(" .-•*") for p in re.split(r"\n|;|,\s+(?:and\s+|then\s+)?|\.\s+(?=[A-Z])", text)]
    return {"by": "rules", "items": [{"title": p, "words": p, "area": "", "minutes": 0} for p in parts if p]}


def watch_calendar(helper):
    """Only the Planner app may read the calendar, so it runs without a window and copies events here."""
    helper = helper.resolve()
    while helper.exists():
        # The app's own window or an earlier copier already does this job. The model and school helpers don't.
        running = subprocess.run(["/bin/ps", "-axo", "command="], capture_output=True, text=True).stdout.splitlines()
        if not any(c.startswith(str(helper)) and "--model" not in c and "--school" not in c for c in running):
            subprocess.run(["/usr/bin/open", "-gj", str(helper.parents[2]), "--args", "--calendar", str(os.getpid()), "--data", str(A.data.resolve())], capture_output=True)
        time.sleep(60)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--vault", type=Path, help="the folder your notes are in, if it isn't the one in setup.json")
    p.add_argument("--data", type=Path, default=HOME / "Library/Application Support/Planner")
    p.add_argument("--helper", type=Path, default=HOME / "Applications/Planner.app/Contents/MacOS/Planner")
    p.add_argument("--port", type=int, default=8015)
    p.add_argument("--watch-calendar", action="store_true", help="keep the calendar copy fresh without the Planner window")
    p.add_argument("--no-notice", action="store_true", help="don't check off what he did by himself")
    p.add_argument("--no-google", action="store_true", help="read the calendar but never change it")
    p.add_argument("--claude", type=Path, default=CONFIG, help="the Claude app's settings file, for the project tabs")
    p.add_argument("--talks", type=Path, default=HOME / ".claude/projects", help="where Claude keeps its chats, to find the one a task was sent to")
    p.add_argument("--door", type=Path, default=HOME / "Library/Application Support/Swoop/ask.sock", help="where Swoop takes requests")
    p.add_argument("--phone-port", type=int, default=PHONE_PORT, help="where the iPhone app's requests arrive, once phone.json names an owner")
    p.add_argument("--canvas", default="", help="your school's Canvas address, if it isn't the one in Settings")
    p.add_argument("--gradescope", default="https://www.gradescope.com")
    A = p.parse_args()
    A.vault = notes_folder(A.vault, A.data)
    A.canvas = A.canvas or load("settings.json", {}).get("canvas", "")
    ThreadingHTTPServer.allow_reuse_address = True
    try: server = ThreadingHTTPServer(("127.0.0.1", A.port), Handler)  # first of all, so a second planner stops here, before it touches a note
    except OSError as e: raise SystemExit(f"The planner can't start: port {A.port} is taken ({e.strerror}).")
    V, M, T = Vault(A.vault, A.data), Model(A.helper), Sections(A.vault, A.data / "tabs.json", A.claude)
    X = School(V, A.helper, A.data, LOCK, {"canvas": A.canvas.rstrip("/"), "gradescope": A.gradescope.rstrip("/")})
    G = Google(V, A.data, A.helper, LOCK, lambda: load("settings.json", {}), step, Bad, write)
    C = ChatTodos(V, T, A.data, LOCK, load, write)
    H = Handoff(V, lambda i: T.of(i, {t["name"] for t in T.tabs({i["project"]})}), lambda: T.tabs() and T.names, A.data, LOCK, load, write, Bad, chats=T.folder, talks=A.talks, door=A.door)
    S = Voice(A.data, Bad)
    HUES = Colors(A.data / "colors.json", write)
    O = Organizer(V, M, step, A.data, LOCK, load, write, G.others, lambda: load("settings.json", {}))
    O.wake = G.wake.set
    N = Notice(V, S, A.data, LOCK, load, write)
    N.wake = G.wake.set
    if not A.no_google: O.ready = G.caught_up
    V.renamed = keep_order
    if A.watch_calendar: threading.Thread(target=watch_calendar, args=(A.helper,), daemon=True).start()
    threading.Thread(target=X.keep_fresh, daemon=True).start()
    threading.Thread(target=C.keep_matched, daemon=True).start()
    threading.Thread(target=H.keep_matched, daemon=True).start()
    threading.Thread(target=O.keep_tidy, daemon=True).start()
    if not A.no_notice: threading.Thread(target=N.keep_noticing, daemon=True).start()
    if not A.no_google: threading.Thread(target=G.keep_synced, daemon=True).start()
    try: Phone(V, state, G.wake.set, A.data, LOCK, load, write, Bad, lambda: O.trail()).start(A.phone_port)
    except OSError as e: print(f"The iPhone app can't connect: port {A.phone_port} is taken ({e.strerror}).", flush=True)
    server.serve_forever()
