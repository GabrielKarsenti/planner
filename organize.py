"""Keeps the plan up to date by itself.

Early each morning, whatever wasn't done moves to today. When that fills a day, what can wait moves to the next day with room.
Only today and the next three days are planned. What doesn't fit in them loses its day and waits in the list on the left.
Deadlines decide first. Then the Mac's built-in model says how much each task matters. It runs on this Mac, so nothing is sent anywhere.
Days he accepted, times he typed, repeating plans, "Later" and "Tentative" keep their place. The page shows what moved and can undo it.
"""
import json, re, threading, time
from collections import defaultdict
from datetime import date, datetime, timedelta

DAY = re.compile(r"\d{4}-\d\d-\d\d")
STEP = re.compile(r"(.+?) (\d+) - ")
FULL = 300  # minutes of tasks a day can take before something moves on
AHEAD = 3   # days after today that get planned, the same as AHEAD in web/src/lib/busy.ts
NIGHT = 4   # a late evening still belongs to the day before
NOT_BUSY = re.compile(r"avail\w*b\w*ty|avalab|holiday|birthday|motorsport", re.I)
name = lambda i: i["next"] if i["kind"] == "open" and i["next"] else i["title"]
after = lambda day, n: (date.fromisoformat(day) + timedelta(n)).isoformat()
gap = lambda a, b: (date.fromisoformat(b) - date.fromisoformat(a)).days
when = lambda i: {k: i[k] for k in ("day", "time", "due")}


def cycles(plans, today, step):
    """New days for repeating plans that were missed. A missed workout moves its whole cycle along, so the order stays the same."""
    out, groups = {}, defaultdict(list)
    for i in plans:
        if i["repeat"] == "Every 3 days": groups[(i["area"], i["project"]) if i["project"] else i["id"]].append(i)  # one project's plans are one cycle
        elif i["repeat"] in ("Daily", "Weekdays") and i["day"] < today:
            d = date.fromisoformat(i["day"])
            while d.isoformat() < today: d = step(d, i["repeat"], d.day)
            out[i["id"]] = d.isoformat()
    for group in groups.values():  # weekly and monthly plans keep their weekday or date, and wait under today until they're done
        missed = [i["day"] for i in group if i["day"] < today and not re.search(r"\brest\b", i["title"], re.I)]
        first = min(missed) if missed else today
        for i in group:
            d = i["day"]
            while d < first: d = after(d, 3)
            if missed: d = after(d, gap(first, today))
            if d != i["day"]: out[i["id"]] = d
    return out


def plan(items, today, step, room=lambda day: FULL, weight=lambda i: 3, ahead=AHEAD):
    """The new day for every task that should move: {id: day}, or no day when it doesn't fit. It only ever moves things later, and never past a deadline."""
    live = [i for i in items if i["status"] not in ("Done", "Later", "Tentative") and not i["split"] and DAY.fullmatch(i["day"])]
    out = cycles([i for i in live if i["repeat"]], today, step)
    once = [i for i in live if not i["repeat"]]
    day = {i["id"]: max(i["day"], today) for i in once}
    fixed = lambda i: i["day"] >= today and (i["accepted"] or i["time"])
    steps = {i["id"]: (i["project"], m[1], int(m[2])) for i in once for m in [STEP.match(i["title"])] if m}
    def waits(i, d):  # an earlier step of the same job comes after this day
        mine = steps.get(i["id"])
        return mine and any(s[:2] == mine[:2] and s[2] < mine[2] and day[k] > d for k, s in steps.items())
    by = {i["id"]: i["due"] for i in once}  # an earlier step has to be done by the time a later one is due or set
    for i in once:
        mine, last = steps.get(i["id"]), min(filter(None, (i["due"], i["day"] if fixed(i) else "")), default="")
        for k, s in steps.items():
            if mine and last and s[:2] == mine[:2] and s[2] < mine[2]: by[k] = min(by[k] or last, last)
    def score(i, d):
        left = gap(d, by[i["id"]]) if by[i["id"]] else 21
        return min(left, 21) - 4 * (weight(i) - 3) - 3 * (i["status"] == "In progress")
    for n in range(ahead + 1):
        d = after(today, n)
        here = [i for i in once if day[i["id"]] == d]
        stay = [i for i in here if fixed(i) or by[i["id"]] and by[i["id"]] <= d]
        used, limit = sum(i["minutes"] or 30 for i in stay), min(FULL, room(d))
        rest, best = [i for i in here if i not in stay], {}
        job = lambda i: steps[i["id"]][:2] if i["id"] in steps else ("", i["id"])
        for i in rest: best[job(i)] = min(best.get(job(i), 999), score(i, d))
        for i in sorted(rest, key=lambda i: (best[job(i)], job(i), steps.get(i["id"], (0, 0, 0))[2])):  # the steps of one job go together, in order
            size = i["minutes"] or 30
            if waits(i, d) or used and used + size > limit: day[i["id"]] = after(d, 1)
            else: used += size
    out.update({i["id"]: "" if day[i["id"]] > after(today, ahead) else day[i["id"]] for i in once if day[i["id"]] != i["day"]})
    return out


class Organizer:
    def __init__(self, vault, model, step, data, lock, load, write, events, settings):
        self.vault, self.model, self.step, self.file, self.lock, self.load, self.write, self.events, self.settings = vault, model, step, data / "organize.json", lock, load, write, events, settings
        self.saved, self.token, self.wake = load("organize.json", {}), "", lambda: None
        self.ready = lambda: True  # whether the calendar is up to date enough to plan around

    def save(self): self.write(self.file, json.dumps(self.saved, indent=1, ensure_ascii=False).encode())

    def weight(self, i): return self.saved.get("matters", {}).get(name(i), 3)

    def judge(self, items, most=200):
        """Asks the Mac's model about tasks it hasn't seen, one at a time. Without the model, every task counts the same."""
        live = {name(i) for i in items if i["status"] != "Done" and not i["split"]}
        known = {t: n for t, n in self.saved.get("matters", {}).items() if t in live}
        for t in [t for t in sorted(live) if t not in known][:most]:
            found = self.model.rank(t)
            if found is None: break  # no model on this Mac right now
            known[t] = found; self.saved["matters"] = dict(known); self.save()  # each answer takes a second, so none is asked twice

    def rooms(self, items, now):
        """How many minutes each day has between ten in the morning and the end of the day, around his calendar."""
        s, cal, busy = self.settings(), self.load("calendar.json", {}), defaultdict(list)
        cals = {c["id"]: s.get("calendars", {}).get(c["id"], {}).get("busy", not c.get("extra") and not NOT_BUSY.search(c["title"])) for c in cal.get("calendars", [])}
        local = lambda t: datetime.fromisoformat(t.replace("Z", "+00:00")).astimezone()
        for e in self.events(cal.get("events", []), items):
            try:
                if e["allDay"] or e["free"] or e["declined"] or not cals.get(e["calendar"]): continue
                a, z = local(e["start"]), local(e["end"])
            except (KeyError, ValueError, TypeError, AttributeError): continue  # an event without a real time takes no room
            while a < z:
                end = min(z, (a + timedelta(1)).replace(hour=0, minute=0, second=0, microsecond=0))
                busy[a.date().isoformat()].append((a.hour * 60 + a.minute, 1440 if end.date() > a.date() else end.hour * 60 + end.minute)); a = end
        def room(day):
            at, free, last = max(600, now.hour * 60 + now.minute) if day == now.date().isoformat() else 600, 0, s.get("dayEnd", 23) * 60
            for a, z in sorted(busy.get(day, [])): free += max(0, min(a, last) - at); at = max(at, z)
            return free + max(0, last - at)
        return room

    def run(self, now=None):
        """Moves what needs moving, once a day. Returns how many tasks moved."""
        now = now or datetime.now(); today = now.date().isoformat()
        with self.lock: items = self.vault.items()
        if not items: return 0  # the notes can't be read right now
        self.judge(items)
        if self.saved.get("day") == today or self.saved.get("day") and now.hour < NIGHT: return 0
        if not self.ready(): return 0
        with self.lock:
            items = {i["id"]: i for i in self.vault.items()}
            moves, ops = plan(items.values(), today, self.step, self.rooms(list(items.values()), now), self.weight), []
            for k, to in moves.items():
                i, c = items[k], {"day": to}
                if i["repeat"]:
                    if i["due"]: c["due"] = after(i["due"], gap(i["day"], to))
                elif i["time"]: c["time"] = ""  # that hour has passed, so the page finds a new one and he accepts it again
                ops.append({"op": "update", "id": k, "changes": c})
            self.token = self.vault.change(ops, most=len(ops), skip=True)["undo"] if ops else ""  # a note that can't be changed right now doesn't keep the others from moving
            now_ = {i["id"]: i for i in self.vault.items()} if ops else {}
            moved = [{"id": k, "title": name(items[k]), "from": items[k]["day"], "to": to} for k, to in moves.items() if k in now_ and now_[k]["day"] == to]
            trail = {k: t for k, t in self.trail().items() if k in items and t[-1][1] == when(items[k])}  # only while nobody else changed it
            for m in moved: trail[m["id"]] = [*(trail.get(m["id"]) or [[0, when(items[m["id"]])]])[-14:], [time.time(), when(now_[m["id"]])]]
            self.saved = {**self.saved, "day": today, "moved": moved, "trail": trail}; self.save()
        if moved: self.wake()
        return len(moved)

    def trail(self):
        """Where the tasks it moved were before, and since when. A phone that was offline then still talks about the old day."""
        return self.saved.get("trail", {})

    def renamed(self, moved):
        if set(moved) & set(self.trail()): self.saved["trail"] = {moved.get(k, k): t for k, t in self.trail().items()}; self.save()

    def state(self):
        """What moved this morning, for the line above the list. It goes away once it's undone."""
        if self.token and self.token not in self.vault.undo: self.token, self.saved["moved"] = "", []; self.save()
        return {"day": self.saved.get("day", ""), "moved": self.saved.get("moved", []), "undo": self.token}

    def keep_tidy(self):
        while True:
            try: self.run()
            except Exception as e: print("Organizing:", type(e).__name__, e, flush=True)
            time.sleep(120)
