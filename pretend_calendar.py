"""A pretend Google Calendar, so tests and trial copies never touch the real one.

It does what Planner.app does (CalendarCopy in app/main.swift): takes the files in edits/in, changes its own events, copies them to
calendar.json and answers in edits/out. It can also be told to be away, slow, late or broken.

Usage: python3 pretend_calendar.py DATA_FOLDER    runs it for a trial copy, starting from that folder's calendar.json
"""
import json, os, sys, threading, time, uuid
from calendar import monthrange
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

HOME = {"id": "HOME", "title": "me@example.com", "source": "Google", "writable": True, "extra": False, "color": "#9fe1e7"}


def moment(text):
    """Local time as the app reads it: an hour the spring clock change skips isn't a time, and the hour that comes twice in the fall is the later one."""
    t = datetime.fromisoformat(text if "T" in text else text + "T00:00")
    late = t.replace(fold=1).astimezone()
    return int(late.timestamp()) if late.replace(tzinfo=None, fold=0) == t else None

def iso(at): return datetime.fromtimestamp(at, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class Pretend:
    def __init__(self, data, events=(), calendars=(HOME,)):
        self.data, self.calendars, self.events = Path(data), list(calendars), {}
        self.taking, self.making, self.answering, self.pause, self.refuse = True, True, True, 0, lambda op: ""  # how it behaves
        self.log, self.lock, self.going, self.held = [], threading.RLock(), None, []  # every change it was asked for, and what it's still busy with
        for d in ("in", "out"): (self.data / "edits" / d).mkdir(parents=True, exist_ok=True)
        for e in events:  # one row of a real calendar.json
            item, _, at = e["id"].rpartition("/")
            a, z = (int(datetime.fromisoformat(e[k].replace("Z", "+00:00")).timestamp()) for k in ("start", "end"))
            self.events[e["id"]] = {"id": item, "ext": e.get("ext", ""), "title": e["title"], "place": e.get("place", ""), "notes": "", "start": a, "end": z, "allDay": e["allDay"], "calendar": e["calendar"], "free": e.get("free", False),
                                    "repeat": "", "until": None, "skip": set(), "more": {k: e[k] for k in ("can", "repeats", "guests", "declined", "reply", "canReply") if k in e}}
        self.copy()

    # ----- its own events -----
    def times(self, e, a, z):
        """(start, end) of each time of an event between two moments."""
        if not e["repeat"]: return [(e["start"], e["end"])] if e["start"] < z and e["end"] > a or a <= e["start"] < z else []
        out, first, long = [], datetime.fromtimestamp(e["start"]), e["end"] - e["start"]
        d = first.date()
        while True:
            at = int(datetime.combine(d, first.time()).timestamp())
            if at >= z or (e["until"] is not None and at >= e["until"]): return out
            if at + long > a and at not in e["skip"]: out.append((at, at + long))
            if e["repeat"] in ("Daily", "Every 3 days", "Weekly"): d += timedelta({"Daily": 1, "Every 3 days": 3, "Weekly": 7}[e["repeat"]])
            elif e["repeat"] == "Weekdays":
                d += timedelta(1)
                while d.weekday() > 4: d += timedelta(1)
            else:
                while True:  # a month without that day is skipped, as calendars do
                    y, m = (d.year + 1, 1) if d.month == 12 else (d.year, d.month + 1)
                    d = date(y, m, 1)
                    if monthrange(y, m)[1] >= first.day: d = date(y, m, first.day); break

    def rows(self):
        today = datetime.combine(date.today(), datetime.min.time()).timestamp()
        out = []
        for e in self.events.values():
            for a, z in self.times(e, today - 62 * 86400, today + 190 * 86400):
                out.append({"id": f"{e['id']}/{a}", "ext": e["ext"], "title": e["title"], "place": e["place"], "start": iso(a), "end": iso(z), "allDay": e["allDay"], "calendar": e["calendar"], "free": e["free"],
                            "can": True, "repeats": bool(e["repeat"]), "guests": 0, "declined": False, "reply": "", "canReply": False, **e["more"]})
        return sorted(out, key=lambda e: e["start"])

    def copy(self):
        if self.held: return  # it does one thing at a time, so a stuck app copies nothing either
        with self.lock:
            tmp = self.data / f".calendar-{uuid.uuid4().hex[:6]}.tmp"
            tmp.write_text(json.dumps({"status": "ok", "copied": iso(time.time()), "events": self.rows(), "calendars": self.calendars}))
            os.replace(tmp, self.data / "calendar.json")

    def add(self, title, start, end, **more):
        """An event he made himself. Times are local, like 2027-01-04T10:00."""
        with self.lock:
            e = {"id": str(uuid.uuid4()).upper(), "ext": str(uuid.uuid4()).upper(), "title": title, "place": "", "notes": "", "start": moment(start), "end": moment(end), "allDay": "T" not in start,
                 "calendar": self.calendars[0]["id"], "free": False, "repeat": "", "until": None, "skip": set(), "more": {}, **more}
            self.events[e["id"]] = e; self.copy()
        return e

    def move(self, title, start, end):
        """He drags it in Google Calendar."""
        with self.lock:
            e = next(e for e in self.events.values() if e["title"] == title)
            e.update(start=moment(start), end=moment(end), allDay="T" not in start); self.copy()

    def remove(self, title):
        with self.lock:
            for k in [k for k, e in self.events.items() if e["title"] == title]: del self.events[k]
            self.copy()

    def titles(self): return sorted(e["title"] for e in self.events.values() if e["until"] is None or e["until"] > e["start"])

    def local(self):
        """[title, start, end] in local time, the way he'd read his calendar."""
        say = lambda t: datetime.fromtimestamp(t).strftime("%Y-%m-%dT%H:%M")
        return sorted([e["title"], say(e["start"]), say(e["end"])] for e in self.events.values())

    # ----- what it's asked to do, as in make() -----
    def find(self, op):
        mine = [(k, e) for k, e in self.events.items() if e["id"] == op.get("id") or (op.get("ext") and e["ext"] == op["ext"])]
        if isinstance(op.get("at"), int): return next(((k, e) for k, e in mine for a, _ in self.times(e, op["at"] - 86400, op["at"] + 2 * 86400) if a == op["at"]), (None, None))
        if op.get("from"):
            at = moment(op["from"])
            return next(((k, e) for k, e in mine if any(a >= at for a, _ in self.times(e, at, at + 62 * 86400))), (None, None))
        return mine[0] if mine else (None, None)

    def make(self, op):
        no = self.refuse(op)
        if no: return {"error": f"Google Calendar didn’t take that change. {no}"}
        gone = {"error": "Google Calendar didn’t take that change. It was moved or deleted there."}
        do, (key, e) = op.get("do"), (None, None) if op.get("do") == "create" else self.find(op)
        if do == "delete":
            if not e: return gone if "at" in op else {"ok": True}
            if not e["repeat"]: del self.events[key]
            elif op.get("from"):
                e["until"] = moment(op["from"])
                if e["until"] <= e["start"]: del self.events[key]
            else: e["skip"].add(op.get("at", e["start"]))
            return {"ok": True}
        if not e:
            if do == "reply" or (do == "update" and "make" not in op): return gone
            if op.get("calendar") not in {c["id"] for c in self.calendars if c["writable"]}: return gone
            e = {"id": str(uuid.uuid4()).upper(), "ext": str(uuid.uuid4()).upper(), "title": "", "place": "", "notes": op.get("notes", ""), "start": None, "end": None, "allDay": False, "calendar": op["calendar"], "free": False,
                 "repeat": op.get("repeat", ""), "until": None, "skip": set(), "more": {}}
            key = e["id"]
        elif e["repeat"] and "at" in op:  # one time of a repeating event goes its own way
            a = op["at"]; e["skip"].add(a)
            e = {**e, "start": a, "end": a + e["end"] - e["start"], "repeat": "", "skip": set()}; key = f"{e['id']}/{a}"
        if do == "reply": e["more"]["reply"] = op["reply"]; return {"ok": True}
        new = dict(e)
        for k, to in (("title", "title"), ("place", "place")):
            if isinstance(op.get(k), str): new[to] = op[k]
        a, z = (moment(op[k]) if isinstance(op.get(k), str) else None for k in ("start", "end"))
        if a is not None and z is not None: new.update(start=a, end=z, allDay=bool(op.get("allDay")))
        if isinstance(op.get("free"), bool): new["free"] = op["free"]
        if new["start"] is None: return {"error": "Google Calendar didn’t take that change. No start date has been set."}
        if new["end"] < new["start"]: return {"error": "Google Calendar didn’t take that change. The start date must be before the end date."}
        self.events[key] = new
        return {"id": new["id"], "ext": new["ext"], "event": f"{new['id']}/{new['start']}"}

    def take(self):
        """One look in edits/in."""
        if not self.taking or self.held: return 0
        box, n = self.data / "edits/in", 0
        for name in sorted(f for f in os.listdir(box) if f.endswith(".json") and not f.startswith(".")):
            try: raw = (box / name).read_text(); (box / name).unlink()
            except OSError: continue
            try: ops = json.loads(raw)
            except ValueError: continue
            n += 1
            with self.lock:
                self.log += ops
                if not self.making: self.held.append((name, ops, None)); return n
                answers = [self.make(op) for op in ops]; self.copy()
            if self.pause: time.sleep(self.pause)
            if self.answering: self.answer(name, answers)
            else: self.held.append((name, ops, answers)); return n
        return n

    def answer(self, name, answers):
        tmp = self.data / f"edits/.{name}"; tmp.write_text(json.dumps(answers)); os.replace(tmp, self.data / "edits/out" / name)

    def release(self):
        """It wakes up and finishes what it was busy with."""
        held, self.held = self.held, []
        for name, ops, answers in held:
            if answers is None:
                with self.lock: answers = [self.make(op) for op in ops]; self.copy()
            self.answer(name, answers)

    def crash(self): self.held = []; self.copy()  # and was opened again

    def start(self):
        self.going = threading.Event(); last = [time.time()]
        def run():
            while not self.going.is_set():
                self.take()
                if time.time() - last[0] > 300: last[0] = time.time(); self.copy()  # every five minutes, like the real one
                time.sleep(0.01)
        threading.Thread(target=run, daemon=True).start()
        return self

    def stop(self):
        if self.going: self.going.set()


if __name__ == "__main__":
    where = Path(sys.argv[1]).resolve()
    if where == Path.home() / "Library/Application Support/Planner": raise SystemExit("That's the real planner's folder.")
    saved = json.loads((where / "calendar.json").read_text())
    p = Pretend(where, saved["events"], saved["calendars"]).start()
    print(f"Pretend calendar with {len(p.events)} events for {where}", flush=True)
    how = where / "pretend.json"  # {"taking": false}, {"pause": 25}, … changes how it behaves while it runs
    while True:
        try: now = json.loads(how.read_text())
        except (OSError, ValueError): now = {}
        for k in ("taking", "making", "answering", "pause"): setattr(p, k, now.get(k, {"pause": 0}.get(k, True)))
        time.sleep(0.2)
