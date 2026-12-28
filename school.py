"""Brings assignments in from Canvas and Gradescope and keeps their due dates current.

the owner signs in on the real sites, in a window Planner.app opens. No password is read or kept. Canvas then gives a private
calendar link that works by itself. Gradescope has none, so its pages are read through the sign-in that window keeps.
The link stays in the planner's data folder on this Mac, never in the vault. Nothing on either site is ever changed.
"""
import json, os, re, subprocess, threading, time, urllib.request
from datetime import date, datetime, timedelta, timezone
from html.parser import HTMLParser
from urllib.parse import urlparse

SITES = {"canvas": "Canvas", "gradescope": "Gradescope"}
EVERY = 3600
NEEDS = "needs sign-in"


def local(when):
    """An ISO date and time as this Mac's date and clock time."""
    if re.fullmatch(r"\d{4}-\d\d-\d\d", when or ""): return when, ""
    s = re.sub(r"Z$", "+00:00", (when or "").strip().replace(" ", "T", 1).replace(" ", ""))
    s = re.sub(r"([+-]\d\d)(\d\d)$", r"\1:\2", s)
    try: t = datetime.fromisoformat(s)
    except ValueError: return "", ""
    t = t.astimezone() if t.tzinfo else t
    return t.date().isoformat(), t.strftime("%H:%M")


# ---------- Canvas ----------
def read_feed(text):
    """Assignments in a Canvas calendar feed. Class meetings and other events are left to the calendar."""
    if "BEGIN:VCALENDAR" not in text[:200]: raise ValueError("not a calendar")
    out = []
    for block in re.sub(r"\r?\n[ \t]", "", text).split("BEGIN:VEVENT")[1:]:
        f = {}
        for line in block.split("END:VEVENT")[0].splitlines():
            k, _, v = line.partition(":")
            f.setdefault(k.split(";")[0], v)
        m = re.search(r"assignment[-_](?:override[-_])?(\d+)", f.get("UID", "")) or re.search(r"#assignment_(\d+)", f.get("URL", ""))
        if not m or "calendar-event" in f.get("UID", ""): continue
        page = re.search(r"#assignment_(\d+)", f.get("URL", ""))  # an override has its own number, but links to the assignment
        d = f.get("DTSTART", "")
        t = re.match(r"(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)\d\d(Z?))?$", d)
        if not t: continue
        due, at = local(f"{t[1]}-{t[2]}-{t[3]}" + (f"T{t[4]}:{t[5]}:00{'+00:00' if t[6] else ''}" if t[4] else ""))
        name = re.sub(r"\\([,;\\])", r"\1", f.get("SUMMARY", "").replace("\\n", " "))
        c = re.search(r"\s*\[([^\[\]]+)\]\s*$", name)
        course = re.search(r"include_contexts=course_(\d+)", f.get("URL", ""))
        n, u = (page or m)[1], urlparse(f.get("URL", ""))
        out.append({"key": f"canvas-{n}", "title": name[:c.start()] if c else name, "course": c[1] if c else "", "due": due, "at": at, "submitted": False,
                    "url": f"https://{u.netloc}/courses/{course[1]}/assignments/{n}" if course and u.netloc else ""})
    return out

def read_planner(items, site):
    """The same assignments from the signed-in Canvas page, which also says what was handed in."""
    out = []
    for i in items if isinstance(items, list) else []:
        p = i.get("plannable") or {}
        if i.get("plannable_type") not in ("assignment", "quiz", "discussion_topic") or not p.get("due_at"): continue
        n = p.get("assignment_id") or i.get("plannable_id")
        due, at = local(p["due_at"]); sent = i.get("submissions") or {}
        out.append({"key": f"canvas-{n}", "title": p.get("title") or p.get("name") or "", "course": i.get("context_name") or "", "due": due, "at": at,
                    "submitted": isinstance(sent, dict) and bool(sent.get("submitted") or sent.get("graded") or sent.get("excused")), "url": site + i["html_url"] if str(i.get("html_url", "")).startswith("/") else ""})
    return out


# ---------- Gradescope ----------
class Rows(HTMLParser):
    """The course name and the rows of a student's assignment table."""
    def __init__(self):
        super().__init__(); self.course, self.rows, self.row, self.into = "", [], None, None
    def handle_starttag(self, tag, attrs):
        a = dict(attrs); css = a.get("class") or ""
        if tag == "h1" and "courseHeader--title" in css: self.into = "course"
        if tag == "tr": self.row = {"title": "", "status": "", "score": "", "due": "", "id": ""}
        if self.row is None: return
        if tag == "th": self.into = "title"
        elif "submissionStatus--score" in css: self.into = "score"
        elif "submissionStatus--text" in css: self.into = "status"
        if tag == "a" and self.into == "title":
            m = re.search(r"/assignments/(\d+)", a.get("href") or "")
            if m: self.row["id"] = m[1]
        if a.get("data-assignment-id"): self.row["id"] = self.row["id"] or a["data-assignment-id"]
        if tag == "time" and "submissionTimeChart--dueDate" in css and not self.row["due"]: self.row["due"] = a.get("datetime") or ""  # the second one is the late date
    def handle_endtag(self, tag):
        if tag in ("th", "td", "h1"): self.into = None
        elif tag == "div" and self.into in ("status", "score"): self.into = None
        elif tag == "tr" and self.row is not None: self.rows.append(self.row); self.row = None
    def handle_data(self, data):
        if self.into == "course": self.course += data
        elif self.into and self.row is not None: self.row[self.into] += data

def read_gradescope(courses, site):
    out = []
    for c in courses:
        p = Rows(); p.feed(c.get("page") or "")
        for r in p.rows:
            title, (due, at) = " ".join(r["title"].split()), local(r["due"])
            if not title or not due: continue
            status = r["status"].strip().lower()
            out.append({"key": f"gradescope-{r['id'] or re.sub(r'[^a-z0-9]+', '-', (c['id'] + ' ' + title).lower()).strip('-')}", "title": title, "course": c.get("name") or p.course.strip(), "due": due, "at": at,
                        "submitted": bool(r["score"].strip()) or (bool(status) and "no submission" not in status), "url": f"{site}/courses/{c['id']}"})
    return out


# ---------- into the notes ----------
def course_name(text, courses):
    """“MATH.120D-2.001.Fa26” is the class folder MATH 120."""
    m = re.search(r"\b([A-Z]{2,8})[ .\-_]*(\d{2,3})([A-Z]{0,2})(?![A-Z0-9]|-\d\d\b)", (text or "").upper())
    if not m: return " ".join(re.sub(r"[\[\]|]", "", text or "").split())[:40]
    dept = {"CS": "COMPSCI"}.get(m[1], m[1])
    exact, plain = f"{dept} {m[2]}{m[3]}", f"{dept} {m[2]}"
    return exact if exact in courses else plain if plain in courses else exact

plain = lambda s: re.sub(r"[^a-z0-9]+", "", re.sub(r"\b(homework|hw|problem set|pset|ps)\b\s*#?\s*0*(\d+)", r"hw\2", s.lower()))
clock = lambda t: f"{int(t[:2]) % 12 or 12}:{t[3:]} {'AM' if int(t[:2]) < 12 else 'PM'}"

def bring_in(vault, seen, found, today=None):
    """Adds what's new and updates what changed. What the owner changed or deleted himself stays that way. Returns how many were added."""
    today, courses, added = today or date.today(), vault.courses(), 0
    plans = [i for i in vault.items() if i["kind"] == "plan"]
    held = {k: i for i in plans for k in i["source"].split()}
    for a in found:
        a = {**a, "title": " ".join(a["title"].split())[:200], "class": course_name(a["course"], courses)}
        if not a["title"] or not a["due"]: continue
        was, item = seen.get(a["key"]), held.get(a["key"])
        if item:
            c = {}
            if was and was["due"] != a["due"]: c["due"] = a["due"]
            if a["submitted"] and not (was or {}).get("submitted") and item["status"] != "Done": c["status"] = "Done"
            if c: vault.update({"id": item["id"], "changes": c})
        elif not was:
            d = date.fromisoformat(a["due"])
            if a["submitted"] or d < today - timedelta(7): continue  # already handed in, or from an old term
            twin = next((i for i in plans if i["area"] == "Classes" and i["project"] == a["class"] and plain(i["title"]) == plain(a["title"]) and (not i["due"] or abs((date.fromisoformat(i["due"]) - d).days) <= 2)
                         and not any(k.startswith(a["key"].split("-")[0]) for k in i["source"].split())), None)
            if twin:  # the same work on both sites, or typed in by hand before
                twin["source"] = f"{twin['source']} {a['key']}".strip()
                vault.update({"id": twin["id"], "changes": {**({} if twin["due"] else {"due": a["due"]})}}, source=twin["source"])
            else:
                site = SITES[a["key"].split("-")[0]]
                notes = "\n".join(x for x in [f"Due at {clock(a['at'])}." if a["at"] else "", f"[Open in {site}]({a['url']})" if a["url"].startswith("https://") else ""] if x)
                path = vault.create({"fields": {"title": a["title"], "area": "Classes", "project": a["class"], "due": a["due"], "notes": notes}}, source=a["key"])[2]
                plans.append(vault.read("plan", path)); held[a["key"]] = plans[-1]; added += 1
        seen[a["key"]] = {"due": a["due"], "submitted": a["submitted"] or bool((was or {}).get("submitted"))}
    return added


class School:
    def __init__(self, vault, helper, data, lock, sites):
        self.vault, self.helper, self.file, self.lock, self.sites = vault, helper, data / "school.json", lock, sites
        self.busy, self.turn = {}, threading.Lock()
        try: self.d = json.loads(self.file.read_text())
        except (OSError, ValueError): self.d = {}
        self.d.setdefault("seen", {})
        for s in SITES: self.d.setdefault(s, {})

    def save(self):
        self.file.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.file.with_suffix(".tmp")
        with open(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f: json.dump(self.d, f, indent=1)
        os.replace(tmp, self.file)

    def state(self):  # the private link never leaves this class
        return {s: {"on": bool(self.d[s].get("on")), "doing": self.busy.get(s, ""), "checked": self.d[s].get("checked", ""), "problem": self.d[s].get("problem", "")} for s in SITES}

    def ask(self, site, *more, wait=90):
        """Runs Planner.app's reader for one site and returns what it printed."""
        try: r = subprocess.run([str(self.helper), "--school", site, "--site", self.sites[site], *more], capture_output=True, text=True, timeout=wait)
        except (OSError, subprocess.TimeoutExpired): return {}
        try: return json.loads(r.stdout.strip().splitlines()[-1])
        except (ValueError, IndexError): return {}

    def feed(self, link):
        u = urlparse(link.strip().replace("webcal://", "https://"))
        host = urlparse(self.sites["canvas"]).hostname
        if u.hostname != host or not u.path.startswith("/feeds/calendars/"): raise ValueError(f"That isn't a Canvas calendar link. It starts with {self.sites['canvas']}/feeds/calendars/.")
        return u.geturl()

    def check(self, site, sign_in=False):
        """Reads one site and saves what it found. With sign_in, a window opens for the owner first."""
        with self.turn:
            d, found = self.d[site], None
            try:
                self.busy[site] = "Waiting for you to sign in" if sign_in else "Checking"
                got = self.ask(site, wait=900) if sign_in else self.ask(site, "--quiet")
                if sign_in and not got.get("signedIn"): return  # the window was closed
                self.busy[site] = "Checking"
                if site == "canvas":
                    if got.get("feed"): d["feed"] = self.feed(got["feed"])
                    if d.get("feed"):
                        with urllib.request.urlopen(urllib.request.Request(d["feed"], headers={"User-Agent": "Planner"}), timeout=30) as r: found = read_feed(r.read(8_000_000).decode("utf-8", "replace"))
                    if got.get("signedIn"):
                        rich = {a["key"]: a for a in read_planner(got.get("items"), self.sites[site])}
                        found = [{**a, "submitted": rich.get(a["key"], a)["submitted"]} for a in found or []] + [a for k, a in rich.items() if k not in {x["key"] for x in found or []}]
                elif got.get("signedIn"): found = read_gradescope(got.get("courses", []), self.sites[site])
                if found is None: d["problem"] = NEEDS if "signedIn" in got else "It couldn’t be reached. The planner will try again."; return
                with self.lock: bring_in(self.vault, self.d["seen"], found)
                d.update(on=True, problem="", checked=datetime.now(timezone.utc).isoformat(timespec="seconds"))
            except (OSError, ValueError): d["problem"] = "It couldn’t be read. The planner will try again."
            finally: self.busy.pop(site, None); d["tried"] = time.time(); self.save()

    def do(self, b):
        site, what = b.get("site"), b.get("do")
        if site not in SITES: raise ValueError("The planner doesn't know that site.")
        if what == "link":
            self.d[site].update(feed=self.feed(str(b.get("link", ""))), on=True); self.save()
        elif what == "stop":
            self.d[site] = {}; self.save(); threading.Thread(target=self.ask, args=(site, "--forget"), daemon=True).start(); return
        elif what not in ("sign in", "check"): raise ValueError("The planner doesn't know that change.")
        if site in self.busy: return
        self.busy[site] = "Checking"
        threading.Thread(target=self.check, args=(site, what == "sign in"), daemon=True).start()

    def keep_fresh(self):
        while True:
            for s in SITES:
                if self.d[s].get("on") and s not in self.busy and time.time() - self.d[s].get("tried", 0) > EVERY: self.check(s)
            time.sleep(120)
