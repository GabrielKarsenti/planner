"""Keeps Google Calendar in step with the planner.

A plan gets an event once the owner accepts its day and time in the planner, and never an all-day one. Only the Planner app may touch the Mac's calendar, so changes are left as small files in
"edits/in" and the app answers in "edits/out". The Mac then sends them to Google by itself. google.json remembers which event belongs to which plan.
"""
import json, os, re, secrets, subprocess, threading, time
from datetime import date, datetime, timedelta, timezone

DAY = re.compile(r"\d{4}-\d\d-\d\d")
WHEN = re.compile(r"\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d")
KEYS = ("title", "day", "time", "minutes", "repeat")


class Google:
    def __init__(self, vault, data, helper, lock, settings, step, bad, write):
        self.vault, self.data, self.helper, self.lock, self.settings, self.step, self.bad, self.write = vault, data, helper, lock, settings, step, bad, write
        self.wake, self.one, self.problem = threading.Event(), threading.Lock(), ""; self.waited = 0
        self.map = self.load("google.json", {})

    def load(self, name, default):
        try: return json.loads((self.data / name).read_text())
        except (OSError, ValueError): return default

    def save(self): self.write(self.data / "google.json", json.dumps(self.map, indent=1, ensure_ascii=False).encode())

    # ----- the Planner app makes the changes -----
    def ask(self, ops, wait=20):
        """Hands changes to the Planner app and waits for its answer: one result for each change."""
        box, answer = self.data / "edits/in", self.data / "edits/out"
        for d in (box, answer): d.mkdir(parents=True, exist_ok=True)
        name = f"{int(time.time() * 1000)}-{secrets.token_hex(4)}.json"
        self.write(box / name, json.dumps(ops).encode())
        end, opened = time.time() + wait, False
        while time.time() < end:
            if (answer / name).exists():
                found = json.loads((answer / name).read_text()); (answer / name).unlink()
                return found
            if not opened and time.time() > end - wait + 3 and (box / name).exists():  # nobody picked it up, so the app isn't running
                opened = True
                subprocess.run(["/usr/bin/open", "-gj", str(self.helper.resolve().parents[2]), "--args", "--calendar", str(os.getpid()), "--data", str(self.data.resolve())], capture_output=True)
            time.sleep(0.05)
        try: (box / name).unlink()  # so it can't happen later by surprise
        except FileNotFoundError: pass
        raise OSError(None, "The Planner app didn't answer, so Google Calendar wasn't changed")

    def calendar(self, cals):
        """Where plans go: the one picked in Settings, or the main calendar of the Google account."""
        want, able = self.settings().get("google", ""), [c for c in cals if c.get("writable")]
        if want == "off": return None
        return next((c["id"] for c in able if c["id"] == want), None) or next((c["id"] for c in able if "@" in c["title"]), None)

    # ----- plans to events -----
    def want(self, i, old):
        if not (i.get("accepted") and i["time"] and DAY.fullmatch(i["day"])) or i.get("split") or i.get("status") == "Tentative": return None  # nothing goes on the calendar until he accepts it
        minutes = old["minutes"] if i["guessed"] and old else i["minutes"] or 30  # a guess that drifts a little isn't a change
        return {"title": i["next"].rstrip(".") if i["kind"] == "open" and i["next"] else i["title"], "day": i["day"], "time": i["time"], "minutes": minutes, "repeat": i["repeat"]}

    def next_day(self, day, repeat, since):
        """The first day of a repeating plan that is not before `since`."""
        d, start = date.fromisoformat(day), date.fromisoformat(day)
        while d.isoformat() < since: d = self.step(d, repeat, start.day)
        return d.isoformat()

    def same(self, old, new):
        if any(old[k] != new[k] for k in KEYS if k != "day"): return False
        if not new["repeat"]: return old["day"] == new["day"]
        return new["day"] >= old["day"] and self.next_day(old["day"], old["repeat"], new["day"]) == new["day"]  # finishing one moves the plan along the same series

    @staticmethod
    def event(w):
        if not w["time"]: return {"title": w["title"], "start": w["day"] + "T00:00", "end": w["day"] + "T00:00", "allDay": True}
        start = datetime.fromisoformat(f"{w['day']}T{w['time']}")
        return {"title": w["title"], "start": start.strftime("%Y-%m-%dT%H:%M"), "end": (start + timedelta(minutes=w["minutes"])).strftime("%Y-%m-%dT%H:%M"), "allDay": False}

    def moved_in_google(self, events):
        """A plan whose event was moved in Google Calendar follows it. Repeating plans are changed in the planner."""
        by = {e["id"].split("/")[0]: e for e in events}
        for key, old in list(self.map.items()):
            e = by.get(old["id"]) or next((x for x in events if old.get("ext") and x.get("ext") == old["ext"]), None)
            if not e or old["repeat"]: continue
            a, z = (datetime.fromisoformat(e[k].replace("Z", "+00:00")).astimezone() for k in ("start", "end"))
            now = {"title": e["title"], "day": a.date().isoformat(), "time": "" if e["allDay"] else a.strftime("%H:%M"), "minutes": old["minutes"] if e["allDay"] else max(5, min(1440, round((z - a).total_seconds() / 60)))}
            if all(now[k] == old[k] for k in now): continue
            if e["allDay"] and old["time"]: self.map[key] = {**old, "time": ""}; self.save(); continue  # tasks are never all-day, so it gets its time back
            with self.lock:
                try: item = self.vault.read(*self.vault.find(key))
                except (ValueError, OSError): continue
                if not item or item["status"] == "Done" or item["day"] != old["day"] or item["time"] != old["time"]: continue  # the plan changed too, and the planner wins
                changes = {k: v for k, v in now.items() if v != old[k] and not (k == "title" and item["kind"] == "open")}
                if changes:
                    done = self.vault.update({"id": key, "changes": changes})
                    new = self.vault.key(done[2])
                    if new != key: self.vault.renamed({key: new}); key = new
                self.map[key] = {**self.map[key], **now}
            self.save()

    def caught_up(self):
        """Takes in what he moved in Google before the day is planned, so his move wins. False while the copy is too old to know."""
        cal = self.load("calendar.json", {})
        if not self.map or cal.get("status") != "ok": return True
        old = (datetime.now(timezone.utc) - datetime.fromisoformat(cal.get("copied", "2000-01-01T00:00:00Z").replace("Z", "+00:00"))).total_seconds() > 420  # it is copied every five minutes
        self.waited = self.waited + 1 if old else 0
        if old: return self.waited > 10  # the calendar isn't being copied at all, so don't wait for it forever
        with self.one: self.moved_in_google(cal["events"])
        return True

    def sync(self):
        """Makes, moves and removes events until they match the plans. Nothing happens when they already do."""
        cal = self.load("calendar.json", {})
        if cal.get("status") != "ok" or not any("writable" in c for c in cal["calendars"]): return
        home = self.calendar(cal["calendars"])
        if not home: return
        if self.map: self.moved_in_google(cal["events"])
        with self.lock: items = {i["id"]: i for i in self.vault.items()}
        if not items: return  # the notes can't be read right now
        today, jobs = date.today().isoformat(), []
        remove = lambda old: {"do": "delete", "id": old["id"], "ext": old.get("ext", ""), "day": old["day"], **({"from": max(today, old["day"])} if old["repeat"] else {})}
        def make(key, w, old=None):
            if not old and not w["repeat"] and w["day"] < today: return  # the past isn't copied
            if w["repeat"]: w = {**w, "day": self.next_day(w["day"], w["repeat"], today)}
            jobs.append((key, w, {"do": "create", "calendar": home, "repeat": w["repeat"], "notes": "From Planner", "free": not w["time"], **self.event(w)}))
        for key, i in items.items():
            old = self.map.get(key)
            if i["status"] == "Done": continue  # what's finished stays where it was
            w = self.want(i, old)
            if old and (not w or not self.same(old, w)):
                if w and not w["repeat"] and not old["repeat"]: jobs.append((key, w, {"do": "update", "id": old["id"], "ext": old.get("ext", ""), "day": old["day"], "calendar": home, "make": True, "notes": "From Planner", "free": not w["time"], **self.event(w)})); continue
                jobs.append((key, None, remove(old)))
                if w: make(key, w, old)
            elif w and not old: make(key, w)
        kept = {v["id"] for k, v in self.map.items() if k in items}
        for key in self.map.keys() - items.keys():
            if self.map[key]["id"] in kept: self.map.pop(key)  # the plan was renamed while its event was being saved
            else: jobs.append((key, None, remove(self.map[key])))
        for at in range(0, len(jobs), 25):
            part = jobs[at:at + 25]
            failed = ""
            for (key, w, _), r in zip(part, self.ask([j[2] for j in part])):
                if r.get("error"): failed = r["error"]
                elif w: self.map[key] = {**w, "id": r["id"], "ext": r.get("ext", "")}
                else: self.map.pop(key, None)
            self.save()
            if failed: raise OSError(None, failed)

    def keep_synced(self):
        while True:
            self.wake.wait(60); self.wake.clear(); time.sleep(0.3)  # a drag is one change, not ten
            try:
                with self.one: self.sync()
                self.problem = ""
            except Exception as e: self.problem = getattr(e, "strerror", None) or str(e) or "Google Calendar couldn't be changed"

    def renamed(self, moved):
        for a, b in moved.items():
            if a in self.map: self.map[b] = self.map.pop(a)
        self.save()

    # ----- what the page needs -----
    def others(self, events, items):
        """The calendar without the events that are already on the page as plans."""
        days = {i["id"]: i["day"] for i in items}; logged = {i["id"]: {r["done"] for r in i.get("log") or []} for i in items}
        ours = {x: (old["repeat"], days.get(key, ""), logged.get(key, ())) for key, old in self.map.items() for x in (old["id"], old.get("ext")) if x}
        def mine(e):
            got = ours.get(e["id"].split("/")[0]) or ours.get(e.get("ext"))
            if not got or not got[0]: return bool(got)
            day = datetime.fromisoformat(e["start"].replace("Z", "+00:00")).astimezone().date().isoformat()
            return day >= got[1] or day in got[2]  # earlier times of a repeating plan are history, unless its note says when he really did it
        return [e for e in events if not mine(e)]

    def state(self):
        cals = self.load("calendar.json", {}).get("calendars", [])
        return {"calendar": self.calendar(cals) or "", "problem": self.problem}

    def edit(self, b):
        """Changes one event he sees on the calendar. Only that day of a repeating event changes."""
        do = b.get("do")
        if do not in ("update", "delete", "create", "reply"): raise self.bad("The planner doesn't know that change.")
        c, cal = {}, self.load("calendar.json", {"calendars": [], "events": []})
        for k in ("title", "place"):
            if k in b:
                if not isinstance(b[k], str) or (k == "title" and not b[k].strip()): raise self.bad("Give it a name first.")
                c[k] = " ".join(b[k].split())[:300]
        for k in ("start", "end"):
            if k in b:
                if not isinstance(b[k], str) or not WHEN.fullmatch(b[k]): raise self.bad("That isn't a real time.")
                c[k] = b[k]
        if ("start" in c) != ("end" in c) or ("start" in c and (c["end"] < c["start"] or c["end"] == c["start"] and not b.get("allDay"))): raise self.bad("It has to end after it starts.")
        if "start" in c: c["allDay"] = bool(b.get("allDay"))
        if do == "create":
            if not {"title", "start"} <= c.keys() or b.get("calendar") not in {x["id"] for x in cal["calendars"] if x.get("writable")}: raise self.bad("That calendar can't be changed here.")
            op = {"do": do, "calendar": b["calendar"], "repeat": "", "free": bool(b.get("free")), **c}
        else:
            e = next((e for e in cal["events"] if e["id"] == b.get("id")), None)
            if not e: raise self.bad("That event was moved or deleted in Google Calendar.")
            if do == "reply":
                if b.get("reply") not in ("yes", "no", "maybe") or not e.get("canReply"): raise self.bad("Answer this invitation in Google Calendar.")
                c = {"reply": b["reply"]}
            elif not e.get("can"): raise self.bad("Only the person who made this event can change it.")
            item, start = e["id"].rsplit("/", 1)
            op = {"do": do, "id": item, "at": int(start), **(c if do != "delete" else {})}
        with self.one: r = self.ask([op])[0]
        if r.get("error"): raise self.bad(r["error"])
        return r
