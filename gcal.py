"""Keeps Google Calendar in step with the planner.

A plan gets an event once the owner accepts its day and time in the planner, and never an all-day one. Only the Planner app may touch the Mac's calendar, so changes are left as small files in
"edits/in" and the app answers in "edits/out". The Mac then sends them to Google by itself. google.json remembers which event belongs to which plan.

Each change is asked for once. A copy of it waits in "edits/sent" until its answer is written down, and nothing new is asked while nobody knows what became of the last one.
"""
import json, os, re, secrets, subprocess, threading, time
from datetime import date, datetime, timedelta, timezone

DAY = re.compile(r"\d{4}-\d\d-\d\d")
WHEN = re.compile(r"\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d")
KEYS = ("title", "day", "time", "minutes", "repeat")
BUSY = "Google Calendar hasn't answered the last change yet"


def moment(iso): return datetime.fromisoformat(iso.replace("Z", "+00:00"))
def place(e): return [e["title"], int(moment(e["start"]).timestamp()), int(moment(e["end"]).timestamp()), bool(e["allDay"])]


class Google:
    handed = ""  # the file the app is working on

    def __init__(self, vault, data, helper, lock, settings, step, bad, write):
        self.vault, self.data, self.helper, self.lock, self.settings, self.step, self.bad, self.write = vault, data, helper, lock, settings, step, bad, write
        self.wake, self.one, self.problem = threading.Event(), threading.Lock(), ""; self.waited = 0
        self.missing, self.gone = {}, {}  # since when a note, or an event, can't be found
        self.map = self.load("google.json", {})

    def load(self, name, default):
        try: return json.loads((self.data / name).read_text())
        except (OSError, ValueError): return default

    def save(self): self.write(self.data / "google.json", json.dumps(self.map, indent=1, ensure_ascii=False).encode())

    # ----- the Planner app makes the changes -----
    def boxes(self):
        all_ = [self.data / "edits" / d for d in ("in", "out", "sent")]
        for d in all_: d.mkdir(parents=True, exist_ok=True)
        return all_

    def ask(self, ops, wait=20):
        """Hands changes to the Planner app and waits for its answer: one result for each change. The caller writes that down and then calls `heard`."""
        if self.late(): raise OSError(None, BUSY + ". Try again in a moment.")
        box, answer, sent = self.boxes()
        name = f"{int(time.time() * 1000)}-{secrets.token_hex(4)}.json"
        for d, say in ((sent, self.noted(ops)), (box, ops)): self.write(d / name, json.dumps(say).encode())
        end, opened = time.time() + wait, False
        while time.time() < end:
            if (answer / name).exists():
                self.handed = name; return json.loads((answer / name).read_text())
            if not opened and time.time() > end - wait + 3 and (box / name).exists(): opened = True; self.open()  # nobody picked it up, so the app isn't running
            time.sleep(0.05)
        try: (box / name).unlink()  # so it can't happen later by surprise
        except FileNotFoundError: self.touch(sent / name); raise OSError(None, "The Planner app is taking long, so that change may still reach Google Calendar. Look there before you try it again")
        (sent / name).unlink(); raise OSError(None, "The Planner app didn't answer, so Google Calendar wasn't changed. Try again in a minute")

    def noted(self, ops):
        """The same changes, with what already has such a title. So one the app made can be told apart later, even if it was moved in Google since."""
        new = {op["title"] for op in ops if "plan" in op and op["do"] != "delete"}; had = {}
        for e in self.load("calendar.json", {"events": []})["events"] if new else []:
            if e.get("title") in new: had.setdefault(e["title"], set()).add(e["id"].split("/")[0])
        return [{**op, "had": sorted(had.get(op["title"], ()))} if "plan" in op and op["do"] != "delete" else op for op in ops]

    def open(self): subprocess.run(["/usr/bin/open", "-gj", str(self.helper.resolve().parents[2]), "--args", "--calendar", str(os.getpid()), "--data", str(self.data.resolve())], capture_output=True)

    def heard(self):
        """The last answer is written down, so its files can go."""
        if not self.handed: return
        for d in ("sent", "out"): (self.data / "edits" / d / self.handed).unlink(missing_ok=True)
        self.handed = ""

    def late(self):
        """Writes down answers that came late. True while it isn't known whether a change was made: then nothing else may be asked, or it could happen twice."""
        box, answer, sent = self.boxes(); waiting = False
        for f in sorted(sent.glob("*.json")):
            try: ops = json.loads(f.read_text())
            except ValueError: f.unlink(); continue
            if (answer / f.name).exists(): self.took(ops, json.loads((answer / f.name).read_text())); self.handed = f.name; self.heard(); continue
            if min(self.copied(), time.time() - 45) > f.stat().st_mtime + 1: self.took(ops, self.look(ops)); f.unlink(); continue  # the app was started again since, and its new copy shows what happened
            waiting = True
        return waiting

    def leftovers(self):
        """What a planner that was stopped left behind. A change the app hasn't taken is dropped, because it's found again."""
        box, answer, sent = self.boxes()
        for f in box.glob("*.json"):
            try: f.unlink(); (sent / f.name).unlink(missing_ok=True)
            except FileNotFoundError: pass  # the app took it just now
        for f in answer.glob("*"):
            if not (sent / f.name).exists(): f.unlink(missing_ok=True)
        for f in sent.glob("*.json"): self.touch(f)

    @staticmethod
    def touch(f): now = time.time(); os.utime(f, (now, now))

    def copied(self):
        """When the app last copied the calendar."""
        try: return moment(self.load("calendar.json", {})["copied"]).timestamp()
        except (KeyError, ValueError, AttributeError): return 0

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

    def next_day(self, day, repeat, since, monthday=None):
        """The first day of a repeating plan that is not before `since`."""
        d, start = date.fromisoformat(day), date.fromisoformat(day)
        while d.isoformat() < since: d = self.step(d, repeat, monthday or start.day)
        return d.isoformat()

    def shown(self, day, repeat, since):
        """The same for its event. A calendar leaves out the months that don't have that day."""
        d = self.next_day(day, repeat, since)
        while repeat == "Monthly" and d[8:] != day[8:]: d = self.next_day(day, repeat, (date.fromisoformat(d) + timedelta(1)).isoformat())
        return d

    def same(self, old, new):
        if any(old[k] != new[k] for k in KEYS if k != "day") or old.get("utc", self.utc(old)) != self.utc(old): return False  # or the Mac is in another time zone now: a task keeps the hour he picked
        if not new["repeat"]: return old["day"] == new["day"]
        since = max(date.today().isoformat(), new["day"])
        return self.shown(old["day"], old["repeat"], since) == self.next_day(new["day"], new["repeat"], since)  # finishing one moves the plan along the same series

    @staticmethod
    def utc(w):
        """How far the Mac's clock is from UTC at that moment, in minutes."""
        return round(datetime.fromisoformat(f"{w['day']}T{w['time'] or '12:00'}").astimezone().utcoffset().total_seconds() / 60)

    @staticmethod
    def event(w):
        at = datetime.fromisoformat(f"{w['day']}T{w['time']}"); real = at.timestamp() + 60 * w["minutes"]
        start, end = datetime.fromtimestamp(at.timestamp()), datetime.fromtimestamp(real)  # an hour that is skipped when the clock changes becomes the next one
        if end.fold or end <= start: end = start + timedelta(minutes=w["minutes"])  # and the hour that comes twice can't be told apart
        return {"title": w["title"], "start": start.strftime("%Y-%m-%dT%H:%M"), "end": end.strftime("%Y-%m-%dT%H:%M"), "allDay": False}

    def moved_in_google(self, events, copied=None):
        """A plan whose event was moved in Google Calendar follows it. Repeating plans are changed in the planner."""
        by = self.found(events); copied = time.time() if copied is None else copied
        for key, old in list(self.map.items()):
            e = by(old)
            if not e or old["repeat"] or old.get("at", 0) > copied + 1: continue  # or the copy is from before the planner's own change
            try: seen = place(e); a, z = (moment(e[k]).astimezone() for k in ("start", "end"))
            except (KeyError, ValueError, TypeError, AttributeError): continue
            now = {"title": e["title"] if e["title"].strip() else old["title"], "day": a.date().isoformat(), "time": "" if e["allDay"] else a.strftime("%H:%M"), "minutes": old["minutes"] if e["allDay"] else max(5, min(1440, round((z - a).total_seconds() / 60)))}
            if seen == old.get("there") or seen == old.get("was") and copied - old.get("at", 0) < 600: continue  # where the planner put it, or where it was a moment ago
            if not old.get("there") and all(now[k] == old[k] for k in now): self.map[key] = {**old, "there": seen, "utc": self.utc(old)}; self.save(); continue
            with self.lock:
                if self.map.get(key) is not old: continue
                if e["allDay"] and old["time"]: self.map[key] = {**old, "time": "", "there": seen}; self.save(); continue  # tasks are never all-day, so it gets its time back
                try: item = self.vault.read(*self.vault.find(key))
                except (ValueError, OSError): continue
                if not item or item["status"] == "Done": self.map[key] = {**old, "there": seen}; self.save(); continue
                if item["day"] != old["day"] or item["time"] != old["time"]: continue  # the plan changed too, and the planner wins
                was = old["there"] if old.get("there") else [old["title"], None, None, False]
                changes = {k: v for k, v in now.items() if (v != was[0] if k == "title" else v != old[k]) and not (k == "title" and item["kind"] == "open")}
                try:
                    if changes:
                        new = self.vault.key(self.vault.update({"id": key, "changes": changes})[2])
                        if new != key: self.vault.renamed({key: new}); key = new
                except (self.bad, OSError): continue
                self.map[key] = {**old, **self.map.get(key, {}), **now, "there": seen}; self.map[key]["utc"] = self.utc(self.map[key])
                self.save()

    @staticmethod
    def found(events):
        """Looks up the event of a plan. Google can give it a new id, and then its other one still fits."""
        ids, exts = {}, {}
        for e in events:
            if isinstance(e.get("id"), str): ids.setdefault(e["id"].split("/")[0], e)
            if e.get("ext"): exts.setdefault(e["ext"], e)
        return lambda old: ids.get(old["id"]) or exts.get(old.get("ext"))

    def deleted_in_google(self, cal, copied):
        """A plan whose event he deleted in Google Calendar stays where it is in the planner, but isn't accepted any more. Two copies have to agree, minutes apart, because a calendar can be half loaded."""
        today, last = date.today(), (date.today() + timedelta(185)).isoformat(); start = datetime.combine(today, datetime.min.time()).timestamp()
        ahead = [e for e in cal["events"] if isinstance(e.get("end"), str) and moment(e["end"]).timestamp() > start]; by, full = self.found(ahead), {e.get("calendar") for e in ahead}
        gone, before = {}, dict(self.map)
        for key, old in before.items():
            e = by(old)
            if e:
                if old.get("in") != e.get("calendar") or e.get("ext") and old.get("ext") != e["ext"]: self.map[key] = {**old, "in": e.get("calendar"), "ext": e.get("ext") or old.get("ext", "")}
            elif old.get("in") in full and old.get("at", 0) < copied and old["day"] <= last and (old["repeat"] or old["day"] >= today.isoformat()): gone[key] = self.gone.get(key, copied)
        self.gone = gone
        if self.map != before: self.save()
        for key, since in gone.items():
            if copied - since < (240 if len(gone) < 3 else 1800): continue
            with self.lock:
                old = self.map.get(key)
                try: item = self.vault.read(*self.vault.find(key))
                except (ValueError, OSError): continue
                if old and item and item["status"] != "Done" and item["accepted"] and (item["day"], item["time"]) == (old["day"], old["time"]) or old and item and item["accepted"] and old["repeat"]:
                    try: self.vault.update({"id": key, "changes": {"accepted": ""}})
                    except (self.bad, OSError): continue
                self.map.pop(key, None); self.save()

    def caught_up(self):
        """Takes in what he moved in Google before the day is planned, so his move wins. False while the copy is too old to know."""
        cal = self.load("calendar.json", {})
        if not self.map or cal.get("status") != "ok": return True
        old = time.time() - self.copied() > 420  # it is copied every five minutes
        self.waited = self.waited + 1 if old else 0
        if old: return self.waited > 10  # the calendar isn't being copied at all, so don't wait for it forever
        with self.one:
            if not self.late(): self.moved_in_google(cal["events"], self.copied())
        return True

    def sync(self):
        """Makes, moves and removes events until they match the plans. Nothing happens when they already do."""
        late = self.late(); cal, copied = self.load("calendar.json", {}), self.copied()
        if cal.get("status") != "ok" or not any("writable" in c for c in cal["calendars"]): return
        home = self.calendar(cal["calendars"])
        if not home: return
        if late: raise OSError(None, BUSY)
        if self.map: self.moved_in_google(cal["events"], copied or None); self.deleted_in_google(cal, copied)
        with self.lock: now, then = self.jobs(cal, home)
        failed = self.work(now)
        failed = self.work([op for op in then if op["plan"] not in self.map]) or failed  # only once the old one is really gone
        if failed: raise OSError(None, failed)

    def jobs(self, cal, home):
        """What the app has to change: first these, and then the new events that wait for an old one to go."""
        items = {i["id"]: i for i in self.vault.items()}
        today, now, then, stamp, unread = date.today().isoformat(), [], [], int(time.time()), getattr(self.vault, "unread", {})
        lost = [k for k in self.map if k not in items and k not in unread]
        def remove(key, old, done=()):
            first = max(today, old["day"])
            if first in done: first = (date.fromisoformat(first) + timedelta(1)).isoformat()  # what he did today stays
            now.append({"do": "delete", "plan": key, "as": None, "id": old["id"], "ext": old.get("ext", ""), "day": old["day"], **({"from": first} if old["repeat"] else {})})
        for key, i in items.items():
            if i["status"] == "Done": continue  # what's finished stays where it was
            old = self.map.get(key); w = self.want(i, old)
            if w and not old: old = self.take_over(key, w, i, lost, cal, home)
            if not w and not old or w and old and self.same(old, w): continue
            if w: w = {**w, "day": self.next_day(w["day"], w["repeat"], today, i.get("monthDay")) if w["repeat"] else w["day"]}; w["utc"] = self.utc(w)
            if w and old and not w["repeat"] and not old["repeat"]: now.append({"do": "update", "plan": key, "as": w, "id": old["id"], "ext": old.get("ext", ""), "day": old["day"], "calendar": home, "make": True, "notes": "From Planner", "free": False, **self.event(w)}); continue
            if old: remove(key, old, [r["done"] for r in i.get("log") or []])
            if w and (old or w["repeat"] or w["day"] >= today): (then if old else now).append({"do": "create", "plan": key, "as": w, "calendar": home, "repeat": w["repeat"], "notes": "From Planner", "free": False, **self.event(w)})  # the past isn't copied
        kept, changed = {v["id"] for k, v in self.map.items() if k in items}, False
        self.missing = {k: self.missing.get(k, stamp) for k in lost if k in self.map}
        for key in self.missing:
            old, binned = self.map[key], key in getattr(self.vault, "binned", ())
            if old["id"] in kept: self.map.pop(key); changed = True  # the plan was renamed while its event was being saved
            elif not binned and (not items or stamp - self.missing[key] < (90 if len(lost) < 4 else 900)): continue  # a note can be away for a moment while iCloud or Obsidian saves it
            elif not binned and not old["repeat"] and old["day"] < today: self.map.pop(key); changed = True  # the past stays as it was
            else: remove(key, old)
        if changed: self.save()
        for op in now + then: op["asked"] = stamp
        return now, then

    def take_over(self, key, w, i, lost, cal, home):
        """The event this plan already has: its note was renamed in Obsidian, or the app made it and nobody heard. Otherwise None."""
        k = next((k for k in lost if k in self.map and k not in getattr(self.vault, "binned", ()) and self.same({**self.map[k], "title": w["title"], **({"minutes": w["minutes"]} if i["guessed"] else {})}, w)), None)
        if k: self.map[key] = self.map.pop(k); self.save(); return self.map[key]
        w = {**w, "day": self.next_day(w["day"], w["repeat"], date.today().isoformat(), i.get("monthDay"))} if w["repeat"] else w
        e = self.spot(w, cal, home)
        if e: self.map[key] = {**w, "utc": self.utc(w), "id": e["id"].split("/")[0], "ext": e.get("ext", ""), "there": place(e), "in": home}; self.save(); return self.map[key]

    def spot(self, w, cal, home):
        """An event in the calendar that looks exactly like this and that no plan has yet."""
        days = [date.fromisoformat(w["day"])]
        if w["repeat"]: days += [self.step(days[0], w["repeat"], days[0].day)]
        meant = [self.meant({**w, "day": d.isoformat()}) for d in days]
        used, rows = {x for v in self.map.values() for x in (v["id"], v.get("ext")) if x}, {}
        for e in cal["events"]:
            if e.get("calendar") != home or not e.get("can", True) or bool(e.get("repeats")) != bool(w["repeat"]) or e.get("title") != w["title"] or e["id"].split("/")[0] in used or e.get("ext") in used: continue
            rows.setdefault(e["id"].split("/")[0], []).append(e)
        for found in rows.values():
            seen = [place(e) for e in found]
            if all(m in seen for m in meant) and min(s[1] for s in seen) >= meant[0][1]: return found[seen.index(meant[0])]

    def fresh(self, w, cal, home, had):
        """An event with this title that came since, wherever it was moved to."""
        used = {x for v in self.map.values() for x in (v["id"], v.get("ext")) if x}
        for e in cal["events"]:
            if e.get("calendar") == home and e.get("can", True) and bool(e.get("repeats")) == bool(w["repeat"]) and e.get("title") == w["title"] and e["id"].split("/")[0] not in used | set(had) and e.get("ext") not in used: return e

    def look(self, ops):
        """What became of changes the app never answered, going by its new copy of the calendar."""
        cal, out = self.load("calendar.json", {"events": []}), []; by = self.found(cal["events"])
        for op in ops:
            w, e, r = op.get("as"), by(op) if "id" in op else None, None
            if op["do"] == "delete" and "plan" in op:
                since = op.get("from", "")
                if not any(moment(x["start"]).astimezone().date().isoformat() >= since for x in cal["events"] if x["id"].split("/")[0] == op["id"] or op.get("ext") and x.get("ext") == op["ext"]): r = {"ok": True}
            elif w:
                if not e: e = self.spot(w, cal, op["calendar"]) or self.fresh(w, cal, op["calendar"], op.get("had", ()))
                elif place(e) != self.meant(w): e = None
                if e: r = {"id": e["id"].split("/")[0], "ext": e.get("ext", "")}
            out.append(r or {"error": "Nobody knows."})
        return out

    def meant(self, w):
        e = self.event(w); return [w["title"], *(int(datetime.fromisoformat(e[k]).timestamp()) for k in ("start", "end")), False]

    def work(self, ops):
        """Has the app make the changes. One that goes wrong doesn't stop the others. Returns what went wrong."""
        failed = ""
        for n in range(0, len(ops), 25): failed = self.took(ops[n:n + 25], self.ask(ops[n:n + 25])) or failed; self.heard()
        return failed

    def took(self, ops, results):
        """Writes down which event belongs to which plan. Returns what went wrong."""
        failed, by = "", self.found(self.load("calendar.json", {}).get("events", []))
        with self.lock:
            for op, r in zip(ops, results):
                key, w = op.get("plan"), op.get("as")
                if r.get("error"): failed = r["error"]; continue
                if not key: continue
                if key not in self.map:  # it may have a new name by now
                    try: key = self.vault.key(self.vault.find(key)[1])
                    except (ValueError, OSError): pass
                old = self.map.pop(key, None)
                if not w: continue
                e = by(r) if "id" in r else None
                self.map[key] = {**w, "id": r["id"], "ext": e.get("ext") or r.get("ext", "") if e else r.get("ext", ""), "at": op.get("asked", 0), **({"in": e.get("calendar")} if e else {}), **({"there": self.meant(w)} if not w["repeat"] else {}), **({"was": old["there"]} if old and old.get("there") else {})}
            self.save()
        return failed

    def keep_synced(self):
        try: self.leftovers()
        except OSError as e: self.problem = e.strerror or ""
        while True:
            self.wake.wait(5 if self.problem.startswith(BUSY) else 60); self.wake.clear(); time.sleep(0.3)  # a drag is one change, not ten
            try:
                with self.one: self.sync()
                self.problem = ""
            except Exception as e: self.problem = getattr(e, "strerror", None) or str(e) or "Google Calendar couldn't be changed"

    def renamed(self, moved):
        with self.lock:
            for a, b in moved.items():
                if a in self.map: self.map[b] = self.map.pop(a)
            self.save()

    # ----- what the page needs -----
    def others(self, events, items):
        """The calendar without the events that are already on the page as plans."""
        ids = dict(self.map)
        plans = [i for i in items if i["id"] in ids]; days = {i["id"]: i["day"] for i in plans}; logged = {i["id"]: {r["done"] for r in i.get("log") or []} for i in plans}
        ours = {x: (old["repeat"], days.get(key, ""), logged.get(key, ())) for key, old in ids.items() for x in (old["id"], old.get("ext")) if x}
        def mine(e):
            got = ours.get(e["id"].split("/")[0]) or ours.get(e.get("ext"))
            if not got or not got[0]: return bool(got)
            day = datetime.fromisoformat(e["start"].replace("Z", "+00:00")).astimezone().date().isoformat()
            return day >= got[1] or day in got[2]  # earlier times of a repeating plan are history, unless its note says when he really did it
        return [e for e in events if not mine(e)]

    def state(self, cals=None):
        if cals is None: cals = self.load("calendar.json", {}).get("calendars", [])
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
        with self.one: r = self.ask([op])[0]; self.heard()
        if r.get("error"): raise self.bad(r["error"])
        return r
