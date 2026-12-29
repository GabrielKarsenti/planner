"""Planner: your plans from Obsidian plus the Mac's calendar, at http://127.0.0.1:8015. Only this Mac can open it.

Plans are saved as notes in "Open Work/Planner Items". Open Work items stay in "Open Work/Open Items".
Usage: python3 server.py [--vault FOLDER] [--port 8015] [--data FOLDER] [--helper PATH]
"""
import argparse, calendar, gzip, hashlib, json, mimetypes, os, re, secrets, subprocess, threading, time, urllib.parse
from collections import OrderedDict
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from queue import Empty, Queue
from chats import ChatTodos
from voice import Voice
from colors import Colors
from gcal import Google
from handoff import Handoff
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


class Bad(ValueError):
    """A request the planner won't save. The message is shown to the person."""


# ---------- notes ----------
def split(text):
    m = re.match(r"---\n(.*?\n)?---[ \t]*(?:\n|$)", text, re.S)
    return (m[1] or "", text[m.end():]) if m else (None, text)

def unquote(v):
    v = v.strip()
    if len(v) > 1 and v[0] == v[-1] == '"':
        try: return json.loads(v)
        except ValueError: return v[1:-1]
    if len(v) > 1 and v[0] == v[-1] == "'": return v[1:-1].replace("''", "'")
    return v

def fields(head):
    out = {}
    for line in head.splitlines():
        m = re.match(r"([\w-]+):(.*)$", line)
        if m: out[m[1]] = unquote(m[2])
    return out

def scalar(key, value):
    if value in (None, ""): return ""
    s = str(value)
    if key in ("title", "next", "time", "ended", "project", "chat", "part_of"): return " " + json.dumps(s, ensure_ascii=False)
    return " " + s

def with_fields(text, changes):
    """Changes only the named property lines. Everything else in the note stays exactly as it was."""
    head, body = split(text)
    if head is None: raise Bad("This note has no properties at the top, so it can't be changed here.")
    lines = head.splitlines(keepends=True)
    for key, value in changes.items():
        new = f"{key}:{scalar(key, value)}\n"
        at = next((i for i, l in enumerate(lines) if l.startswith(key + ":")), None)
        if at is None: lines.append(new); continue
        if at + 1 < len(lines) and re.match(r"\s+\S|-\s", lines[at + 1]): raise Bad(f"“{key}” holds a list in this note. Change it in Obsidian.")
        lines[at] = new
    return "---\n" + "".join(lines) + "---\n" + body

def write(path, data, like=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name[:80]}.{secrets.token_hex(3)}.tmp")
    tmp.write_bytes(data)
    if like: os.chmod(tmp, like.st_mode)
    os.replace(tmp, path)

def label(project):
    m = re.fullmatch(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]", project or "")
    return (m[2] or m[1]) if m else (project or "")

# Each time a repeating plan was finished is a line in its own note, newest first, because the plan itself moves on to its next day.
SESSION = re.compile(r"^- (\d{4}-\d\d-\d\d), (\d{1,2}:\d\d [AP]M) to (\d{1,2}:\d\d [AP]M)[ \t]*$", re.M)
CLOCK = re.compile(r"([01]\d|2[0-3]):[0-5]\d")

def said(t): return datetime.strptime(t, "%H:%M").strftime("%I:%M %p").lstrip("0")

def session(done, ended, took):
    """A finished round as a line. It ends when he said so, and starts as long before that as it took."""
    end = datetime.strptime(ended, "%H:%M"); start = max(end - timedelta(minutes=took), end.replace(hour=0, minute=0))
    return f"- {done}, {said(start.strftime('%H:%M'))} to {said(ended)}"

def sessions(body):
    out = []
    for m in SESSION.finditer(body):
        try: a, z, _ = *(datetime.strptime(x, "%I:%M %p") for x in m.group(2, 3)), date.fromisoformat(m[1])
        except ValueError: continue
        out.append({"done": m[1], "ended": z.strftime("%H:%M"), "took": max(1, int((z - a).total_seconds() // 60))})
    return out[:60]

def with_session(body, line):
    """Adds the line on top of the note's “Done” list, starting the list when there isn't one."""
    m = re.search(r"^## Done[ \t]*\n+", body, re.M)
    if m: return body[:m.end()] + line + "\n" + body[m.end():]
    return (body.rstrip() + "\n" if body.strip() else "") + f"\n## Done\n\n{line}\n"

DEFAULTS = {"Classes": 90, "Internships": 45, "Tutoring": 30, "Projects": 60, "Lifestyle": 60, "Personal": 30}
words = lambda title: {w for w in re.findall(r"[a-z]{3,}", title.lower()) if w not in {"the", "and", "for", "with", "from", "that", "this", "into", "due"}}

def estimate(item, done):
    """How long a task without a length should take: the middle time of the finished cards most like it. Times he typed count before estimates."""
    mine, like = words(item["title"]), []
    for d in done:
        same, shared = d["area"] == item["area"] and d["project"] == item["project"], len(mine & words(d["title"]))
        if shared > 1 or (shared and same): like.append((shared + 2 * same, not d["tookGuess"], d["done"], d["took"]))
    if not like: return DEFAULTS[item["area"]]
    top = max(x[0] for x in like); like = sorted((x for x in like if x[0] >= top - 1), key=lambda x: x[1:3], reverse=True)
    if like[0][1]: like = [x for x in like if x[1]]
    times = sorted(x[3] for x in like[:7]); m = times[len(times) // 2]
    return min(1440, max(5, round(m / 5) * 5 if m < 60 else round(m / 15) * 15))


class Vault:
    def __init__(self, root):
        self.root, self.undo, self.trashed = Path(root), OrderedDict(), {}
        self.notes, self.noting = {}, threading.Lock()  # path: (what the file looked like, what was read from it)

    def folder(self, kind): return self.root / FOLDERS[kind]

    def find(self, item_id):
        kind, _, name = str(item_id).partition("/")
        if kind not in FOLDERS or not name.endswith(".md") or "/" in name or name.startswith("."): raise Bad("That item isn't in the planner.")
        path = self.folder(kind) / name
        if path not in set(self.folder(kind).glob("*.md")): raise Bad("That note was moved or deleted in Obsidian.")
        return kind, path

    def courses(self):
        d = self.root / "School"
        return sorted(p.name for depth in ("*", "*/*") for p in d.glob(depth) if p.is_dir() and re.fullmatch(r"[A-Z]{2,8} \d+[A-Z]*", p.name))  # classes sit in a folder for each term

    def past(self):
        """Classes that are over. They stay on the School page, folded away."""
        return [c for c in self.courses() if (self.root / "School/Past Classes" / c).is_dir()]

    def lifestyle(self):
        d = self.root / "Lifestyle"
        return sorted(p.name for p in d.iterdir() if p.is_dir() and not p.name.startswith(".") and p.name != "Chats") if d.is_dir() else []

    def projects(self):
        found = []
        for group in ("Software Projects", "Engineering Projects", "New Projects"):
            d = self.root / group
            if d.is_dir(): found += [p.name for p in d.iterdir() if p.is_dir() and not p.name.startswith(".") and p.name not in {"Side Projects", "Chats", "Cooling Laptop"}]  # the last one's tab is called Laptop Cooling Sleeve
        return sorted(found + ["Website and Resume"])  # its folder is Professional/Website

    def area(self, name):
        if name in self.courses() or name == "School": return "Classes"
        if name in self.lifestyle(): return "Lifestyle"
        return {"Internships": "Internships", "Tutoring": "Tutoring", "Lifestyle": "Lifestyle"}.get(name, "Projects")

    def read(self, kind, path, areas=None):
        """One note as the planner sees it, or None. An unchanged file isn't read again, and every caller gets its own copy."""
        name, st = str(path), os.stat(path)  # looked at before reading, so a change in between is noticed next time
        seen = (st.st_mtime_ns, st.st_size, st.st_ino, kind, date.today())  # the day too, for notes that say "Today"
        with self.noting: hit = self.notes.get(name)
        if not hit or hit[0] != seen:
            hit = (seen, self.parse(kind, Path(path), st))
            with self.noting: self.notes[name] = hit
        if hit[1] is None: return None
        item = dict(hit[1])  # every value is plain text or a number, so this is a full copy
        if kind == "open":  # an Open Work note's area comes from which folders exist, so it's never remembered
            areas, project = {} if areas is None else areas, item["project"]
            if project not in areas: areas[project] = self.area(project)
            item["area"] = areas[project]
        return item

    def parse(self, kind, path, st):
        text = path.read_bytes().decode("utf-8", "replace")
        head, body = split(text)
        f = fields(head or "")
        if f.get("type") != TYPES[kind]: return None
        project, size = label(f.get("project")), f.get("size", "")
        day = f.get("day", "")
        if day == "Today": day = date.today().isoformat()  # written by the first version of the planner
        if not re.fullmatch(r"\d{4}-\d\d-\d\d|This week", day): day = ""
        minutes = int(f["minutes"]) if re.fullmatch(r"\d{1,4}", f.get("minutes", "")) else SIZES.get(size)
        time_ = f.get("time", "")
        status = f.get("status", "")
        return {
            "id": f"{kind}/{path.name}", "kind": kind, "title": f.get("title") or path.stem, "status": status if status in STATUS[kind] else STATUS[kind][0],
            "area": (f.get("area") if f.get("area") in AREAS else "Personal") if kind == "plan" else "",
            "project": project, "day": day, "time": time_ if re.fullmatch(r"\d\d:\d\d", time_) else "", "minutes": minutes, "size": size,
            "due": f.get("due", "") if re.fullmatch(r"\d{4}-\d\d-\d\d", f.get("due", "")) else "", "repeat": f.get("repeat", "") if f.get("repeat", "") in REPEATS else "",
            "accepted": "yes" if f.get("accepted") == "yes" else "", "next": f.get("next", ""), "chat": f.get("chat", "") if re.match(r"(claude|codex|https):", f.get("chat", "")) else "",
            "notes": body.strip(), "path": str(path), "source": f.get("source", "") if kind == "plan" else "", "partOf": label(f.get("part_of")) if kind == "plan" else "",
            "done": (f.get("done", "") if kind == "plan" or re.fullmatch(r"\d{4}-\d\d-\d\d", f.get("done", "")) else date.fromtimestamp(st.st_mtime).isoformat()) if kind == "plan" or status == "Done" else "",
            "took": int(f["took"]) if re.fullmatch(r"[1-9]\d{0,3}", f.get("took", "")) else None, "tookGuess": f.get("took_by") == "estimate", "guessed": False,
            "ended": f.get("ended", "") if status == "Done" and CLOCK.fullmatch(f.get("ended", "")) else "", "log": sessions(body) if kind == "plan" and f.get("repeat") else [], "saved": int(st.st_mtime * 1000),
        }

    def items(self):
        out, here, areas = [], set(), {}
        for kind in FOLDERS:
            d = str(self.folder(kind))
            try: found = sorted(n for n in os.listdir(d) if n.endswith(".md") and not n.startswith("."))
            except OSError: found = []
            for n in found:
                path = os.path.join(d, n)
                try: item = self.read(kind, path, areas)
                except OSError: continue
                here.add(path)
                if item: out.append(item)
        with self.noting:
            for gone in [p for p in self.notes if p not in here]: del self.notes[gone]
        left = {i["partOf"] for i in out if i["partOf"] and i["status"] != "Done"}
        for i in out: i["split"] = i["kind"] == "open" and i["status"] != "Done" and Path(i["path"]).stem in left  # its open steps stand in for it, and it comes back once they're all done
        done = [i for i in out if i["status"] == "Done" and i["took"]]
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
                try: ok = date.fromisoformat(v).isoformat() == v
                except ValueError: ok = False
                if not ok: raise Bad("That isn't a real date.")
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
        base = re.sub(r"\s+", " ", re.sub(r'[\\/:*?"<>|#^\[\]]', " ", title)).strip(" .")[:90].strip() or "Plan"
        taken = {p.name.casefold() for p in self.folder("plan").glob("*.md") if p != current}
        n, name = 1, base + ".md"
        while name.casefold() in taken: n += 1; name = f"{base} {n}.md"
        return self.folder("plan") / name

    # ----- changes, each one returns (path before, bytes before, path after, bytes after) -----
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
        notes = c.get("notes", "").strip()
        data = ("---\n" + "".join(lines) + "---\n" + (f"\n{notes}\n" if notes else "")).encode()
        write(path, data)
        return None, None, path, data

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
        before, st = path.read_bytes(), path.stat()
        text, c = before.decode("utf-8"), self.clean(kind, op.get("changes", {}))
        target = path
        if "notes" in c:
            notes = c.pop("notes").strip(); head, body = split(text)
            if "notesWere" in op and op["notesWere"].strip() != body.strip(): raise Bad("These notes were changed in Obsidian while you had them open. Close this and open it again.")
            if head is not None: text = "---\n" + head + "---\n" + (f"\n{notes}\n" if notes else "")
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
        if "took" in c: c.setdefault("took_by", "")  # a time typed into the planner is his own, not an estimate
        if kind == "open" and "minutes" in c and "size" not in c and c["minutes"]: c["size"] = "Small" if c["minutes"] <= 45 else "Medium" if c["minutes"] <= 150 else "Big"  # Obsidian's Open Work page shows the size
        elif kind == "open" and "size" in c and "minutes" not in c: c["minutes"] = ""
        for k in ("ended", "took", "took_by", "minutes", "accepted") + (("done",) if kind == "open" and "status" in c and not picked else ()):
            if k in c and k not in has and (not c[k] or k == "done"): del c[k]  # no empty lines. An Open Work note's own file date is its finish date unless he picks another
        if source is not None: c["source"] = source
        data = with_fields(text, c).encode()
        if data != before or target != path:
            if target != path and target.exists(): os.rename(path, target)  # only the capitals changed, which is one file on a Mac
            write(target, data, st)
            if kind == "open" and not set(c) - {"day", "time", "accepted", "size", "minutes", "ended", "took", "took_by", "done"}: os.utime(target, (st.st_atime, st.st_mtime + 1))  # planning a day isn't progress, so "Going stale" stays honest
            if target != path and path.exists() and not os.path.samefile(target, path): path.unlink()
        return path, before, target, data

    def finish(self, op):
        """Done means it just ended, unless `ended` says when. A repeating plan keeps a line about it and moves on to its next day."""
        kind, path = self.find(op.get("id"))
        item, now = self.read(kind, path), datetime.now()
        c = self.clean(kind, {"done": op.get("done") or now.date().isoformat(), "ended": op.get("ended") or now.strftime("%H:%M"), **({"took": op["took"]} if op.get("took") else {})})
        if kind == "open" or not item["repeat"]: return self.update({"id": op["id"], "changes": {"status": "Done", **c}})
        today = now.date()
        start = date.fromisoformat(item["day"]) if re.match(r"\d", item["day"]) else today
        new = step(start, item["repeat"], start.day)
        while new <= today: new = step(new, item["repeat"], start.day)
        f = {"day": new.isoformat()}
        if item["due"]: f["due"] = (date.fromisoformat(item["due"]) + (new - start)).isoformat()
        before, st = path.read_bytes(), path.stat()
        head, body = split(before.decode("utf-8"))
        data = with_fields(f"---\n{head or ''}---\n" + with_session(body, session(c["done"], c["ended"], c.get("took") or item["minutes"] or 30)), {**f, "done": c["done"]}).encode()
        write(path, data, st)
        return path, before, path, data

    def session(self, op):
        """Corrects when a finished round of a repeating plan ended, or how long it took."""
        kind, path = self.find(op.get("id"))
        before, st, was = path.read_bytes(), path.stat(), op.get("was") or {}
        c = self.clean("plan", {k: op.get(k) for k in ("done", "ended", "took") if op.get(k)})
        head, body = split(before.decode("utf-8"))
        old = next((m for m in SESSION.finditer(body) if m[1] == was.get("done") and m[3] == (CLOCK.fullmatch(str(was.get("ended"))) and said(was["ended"]))), None)
        if kind != "plan" or head is None or not old: raise Bad("That one was changed in Obsidian since, so it was left as it is.")
        now = {**sessions(old[0])[0], **c}
        body = body[:old.start()] + session(now["done"], now["ended"], now["took"]) + body[old.end():]
        data = with_fields(f"---\n{head}---\n{body}", {"done": max(x["done"] for x in sessions(body))}).encode()
        write(path, data, st)
        return path, before, path, data

    def delete(self, op):
        kind, path = self.find(op.get("id"))
        if kind != "plan": raise Bad("Open Work notes can only be deleted in Obsidian.")
        before = path.read_bytes()
        trash = self.root / ".trash"  # Obsidian's own trash folder, so a deleted plan can be found again
        trash.mkdir(exist_ok=True)
        spot = trash / path.name
        while spot.exists(): spot = trash / f"{path.stem} {secrets.token_hex(2)}.md"
        os.replace(path, spot)
        self.trashed[path] = spot
        return path, before, None, None

    def change(self, ops):
        if not isinstance(ops, list) or not 0 < len(ops) <= 100: raise Bad("Nothing to save.")
        done = []
        with LOCK:
            try:
                for op in ops:
                    act = {"create": self.create, "update": self.update, "finish": self.finish, "session": self.session, "delete": self.delete}.get(op.get("op"))
                    if not act: raise Bad("The planner doesn't know that change.")
                    done.append(act(op))
            except Exception:
                self.reverse(done); raise
            moved = {self.key(a): self.key(b) for a, _, b, _ in done if a and b and a != b}
            if moved: self.renamed(moved)
            token = secrets.token_hex(8)
            self.undo[token] = done
            while len(self.undo) > 60: self.undo.popitem(last=False)
        return {"undo": token, "ids": [self.key(d[2]) if d[2] else None for d in done]}

    def key(self, path): return f"{self.kind_of(path)}/{path.name}"

    def renamed(self, moved): pass

    def kind_of(self, path): return next(k for k in FOLDERS if path.parent == self.folder(k))

    def reverse(self, done):
        for old, before, new, after in reversed(done):
            if new and new != old and new.exists(): new.unlink()
            if old: write(old, before)
            spot = self.trashed.pop(old, None) if new is None else None
            if spot and spot.exists() and spot.read_bytes() == before: spot.unlink()  # the note is back, so its copy in the trash goes

    def take_back(self, token):
        with LOCK:
            done = self.undo.get(token)
            if done is None: raise Bad("It's too late to undo that here.")
            for old, before, new, after in done:
                later = [d for d in done if d[0] == new and d is not done[-1]]
                if new and not later and (not new.exists() or new.read_bytes() != after): raise Bad("That note changed since, so it was left as it is.")
                if old and not new and old.exists(): raise Bad("A note with that name is there again, so nothing was undone.")
            self.reverse(done); del self.undo[token]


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

def squeezed(name, version, body):
    hit = ZIPPED.get(name)
    if not hit or hit[0] != version: hit = ZIPPED[name] = (version, gzip.compress(body(), 5))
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
        if zipped: body, more["Content-Encoding"] = squeezed("/api/state", tag, lambda: body), "gzip"
        self.out(200, body, cache="no-cache", more=more)

    def local(self):  # stops other websites from reading or changing notes
        hosts, origin = {f"127.0.0.1:{A.port}", f"localhost:{A.port}"}, self.headers.get("Origin")
        return self.headers.get("Host") in hosts and (origin is None or origin in {"http://" + h for h in hosts})

    def do_GET(self):
        if not self.local(): return self.out(403, {})
        path = urllib.parse.unquote(self.path.split("?")[0])
        if path == "/api/ping": return self.out(200, {"planner": 2})
        if path == "/api/state": return self.send_state()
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
            if self.path == "/api/change": r = V.change(b.get("ops")); G.wake.set()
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
        except OSError as e: self.out(500, {"error": f"The note couldn't be saved: {e.strerror}."})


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

def load(name, default):
    try: return json.loads((A.data / name).read_text())
    except (OSError, ValueError): return default

def save_settings(b):
    s = load("settings.json", {})
    if "dayStart" in b or "dayEnd" in b:
        a, z = int(b.get("dayStart", 8)), int(b.get("dayEnd", 23))
        if not 0 <= a < z <= 24: raise Bad("The day has to start before it ends.")
        s["dayStart"], s["dayEnd"] = a, z
    if isinstance(b.get("calendars"), dict):
        s["calendars"] = {**s.get("calendars", {}), **{str(k): {"show": bool(v.get("show")), "busy": bool(v.get("busy"))} for k, v in b["calendars"].items()}}
    if "colors" in b:
        wrong = HUES.pick(b["colors"])
        if wrong: raise Bad(wrong)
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
    G.renamed(moved); H.renamed(moved)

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
    cal = load("calendar.json", {"status": "missing", "calendars": [], "events": []})
    items = V.items()
    cal = {**cal, "events": G.others(cal.get("events", []), items)}
    tabs = T.tabs({i["project"] for i in items if i["area"] != "Classes"}); own = {t["name"] for t in tabs}
    named = names(cal)
    items = [{**i, "tab": T.of(i, own), "matters": O.weight(i)} for i in items if not i["split"]]
    return {"items": items, "colors": colors(items, tabs, named, cal["calendars"]), "tabs": tabs, "chats": T.talks(), "sent": H.state(items), "order": load("order.json", {}), "school": X.state(), "google": G.state(), "organized": O.state(), "noticed": N.state(items), "calendar": cal, "settings": {"dayStart": 8, "dayEnd": 23, "calendars": {}, "google": "", **load("settings.json", {})}, "names": named, "vault": V.root.name}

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
    p.add_argument("--vault", type=Path, default=HOME / "Documents/Notes")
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
    p.add_argument("--canvas", default="https://canvas.instructure.com")
    p.add_argument("--gradescope", default="https://www.gradescope.com")
    A = p.parse_args()
    if not (A.vault / "Open Work").is_dir(): raise SystemExit(f"Can't find the vault at {A.vault}")
    V, M, T = Vault(A.vault), Model(A.helper), Sections(A.vault, A.data / "tabs.json", A.claude)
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
    ThreadingHTTPServer.allow_reuse_address = True
    server = ThreadingHTTPServer(("127.0.0.1", A.port), Handler)
    if A.watch_calendar: threading.Thread(target=watch_calendar, args=(A.helper,), daemon=True).start()
    threading.Thread(target=X.keep_fresh, daemon=True).start()
    threading.Thread(target=C.keep_matched, daemon=True).start()
    threading.Thread(target=H.keep_matched, daemon=True).start()
    threading.Thread(target=O.keep_tidy, daemon=True).start()
    if not A.no_notice: threading.Thread(target=N.keep_noticing, daemon=True).start()
    if not A.no_google: threading.Thread(target=G.keep_synced, daemon=True).start()
    try: Phone(V, state, G.wake.set, A.data, LOCK, load, write, Bad).start(A.phone_port)
    except OSError as e: print(f"The iPhone app can't connect: port {A.phone_port} is taken ({e.strerror}).", flush=True)
    server.serve_forever()
