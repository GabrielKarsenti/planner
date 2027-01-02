"""The iPhone and the Mac have to work by the same rules. A change the phone is still holding must look just like it does once the Mac has it.

Run it with `python3 test_same.py`. It makes its own notes in a temporary folder and runs the rules that are built into the app. `python3 test_same.py 300` tries more days."""
import json, random, subprocess, sys, tempfile, unittest
from datetime import date, datetime, timedelta
from pathlib import Path

MANY = int(sys.argv.pop(1)) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 40
sys.argv = [sys.argv[0]]
import server
from phone import RULES, Phone, trimmed

DAY = lambda n=0: (date.today() + timedelta(n)).isoformat()
RUN = """ObjC.import('Foundation')
function run(a) {
  ;(0, eval)(ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(a[0], 4, null)))
  return JSON.stringify(JSON.parse(ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(a[1], 4, null))).map(c => JSON.parse(globalThis.plans(c.state, c.waiting, [c.now], 7))[0]))
}"""
# What he sees of a task. A task the phone made itself gets its real name and its place in the day's order from the Mac.
SEEN = ("title", "day", "from", "to", "clock", "range", "span", "minutes", "repeats", "again", "accepted", "status", "open", "due", "hint", "over", "tail", "wasDay", "wasTime", "notes", "place")


def drawn(cases):
    with tempfile.NamedTemporaryFile("w", suffix=".json") as f:
        json.dump(cases, f); f.flush()
        r = subprocess.run(["/usr/bin/osascript", "-l", "JavaScript", "-e", RUN, str(RULES), f.name], capture_output=True, timeout=120)
    if r.returncode: raise AssertionError(r.stderr.decode())
    return json.loads(r.stdout)


def shown(plan):
    look = lambda rows: sorted(json.dumps({k: x.get(k) for k in SEEN if k != "notes" or not x.get("repeats")}, sort_keys=True) for x in rows)  # the note of a repeating one gets a line for each round
    return {**{f"{d['day']} {k}": look(d[k]) for d in plan["days"] for k in ("rows", "done", "dues")}, **{f"{d['day']} numbers": [d["room"], d["tasks"], d["suggested"], d["free"]] for d in plan["days"]},
            **{k: look(plan[k]) for k in ("soon", "later", "tentative", "due", "done")}}


class Same(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir="/tmp"); self.addCleanup(self.tmp.cleanup)

    def start(self, n):
        self.root, self.data = Path(self.tmp.name) / f"vault{n}", Path(self.tmp.name) / f"data{n}"; self.data.mkdir()
        for f in server.FOLDERS.values(): (self.root / f).mkdir(parents=True)
        self.v, self.events = v, events = server.Vault(self.root, self.data), []
        self.p = Phone(self.v, lambda: {"items": [{**i, "tab": "", "matters": 0} for i in v.items() if not i["split"]], "colors": {}, "tabs": [], "names": {"courses": [], "students": [], "projects": [], "lifestyle": [], "calendars": []}, "settings": {"dayStart": 8, "dayEnd": 23, "calendars": {}, "google": ""},
            "calendar": {"status": "ok", "calendars": [{"id": "c", "title": "Calendar", "source": "Google", "color": "#336699"}], "events": events}}, lambda: None, self.data, server.LOCK, lambda n, d: d, server.write, server.Bad)

    def notes(self, r):
        """A few days of ordinary and odd tasks."""
        when = lambda: r.choice(["", "", "08:00", "09:30", "13:15", "18:00", "22:45", "23:30"])
        for n in range(r.randint(3, 12)):
            f = {"title": f"Task {n}", "day": r.choice(["", DAY(-3), DAY(-1), DAY(), DAY(), DAY(1), DAY(2), DAY(5)]), "minutes": r.choice([None, 15, 30, 60, 90, 240]), "due": r.choice(["", "", DAY(-1), DAY(), DAY(1), DAY(4)]),
                 "repeat": r.choice([""] * 5 + ["Daily", "Weekdays", "Weekly", "Monthly", "Every 3 days", "Every other day"]), "notes": r.choice(["", "A note\n\n## More\n- one"])}
            if f["day"]: f["time"] = when()
            if f.get("time") and r.random() < .5: f["accepted"] = "yes"
            try: self.v.change([{"op": "create", "fields": f}])
            except server.Bad: pass
        for n in range(r.randint(0, 2)): (self.root / server.FOLDERS["open"] / f"Open {n}.md").write_text(f"---\ntype: open-item\nstatus: {r.choice(['Needs me', 'In progress', 'Later', 'Tentative'])}\nproject: \"[[Thing]]\"\n---\nWhat's left.\n")
        zone = datetime.now().astimezone().tzinfo
        for n in range(r.randint(0, 6)):
            at = datetime.combine(date.today() + timedelta(r.randint(0, 3)), datetime.min.time(), zone) + timedelta(minutes=15 * r.randint(28, 92))
            self.events.append({"id": f"e{n}", "title": f"Event {n}", "start": at.isoformat(), "end": (at + timedelta(minutes=r.choice([30, 75, 180]))).isoformat(), "allDay": False, "calendar": "c", "free": False, "declined": False})

    def press(self, r, state, plan):
        """One change the app can make, from what it shows."""
        rows = {x["id"]: x for d in plan["days"] for x in d["rows"] + d["dues"] if not x.get("tail")}
        rows.update({x["id"]: x for k in ("soon", "later", "tentative", "due") for x in plan[k] if x["id"] not in rows})
        rows = [x for x in rows.values() if x["id"] and x["status"] != "Done"]
        kind = r.choice(["create", "finish", "finish", "move", "time", "accept", "delete", "edit"])
        if kind == "create" or not rows:
            f = {"title": f"New {r.randint(0, 9999)}", "area": "Personal", "day": r.choice(["", DAY(), DAY(1)]), "due": r.choice(["", DAY(2)]), "minutes": r.choice([30, 45, None])}
            if f["day"]: f["time"] = r.choice(["", "10:00", "23:45"])
            return {"op": "create", "fields": f}
        x = r.choice(rows); was = {"day": x["wasDay"], "time": x["wasTime"], "due": x["due"], "status": x["status"]}
        if kind == "delete" and not x["open"]: return {"op": "delete", "id": x["id"]}  # the app has no Delete for an Open Work note
        if kind == "finish": return {"op": "finish", "id": x["id"], **({"was": {"day": x["wasDay"]}} if x["repeats"] else {})}
        c = {"delete": {"status": "Later"}, "move": {"day": DAY(r.choice([0, 1, 1, 3]))}, "time": {"time": r.choice(["", "11:00", "21:30"])}, "edit": r.choice([{"minutes": r.choice([20, 75])}, {"due": r.choice(["", DAY(3)])}, {"status": "Later"}, {"status": "Done"}, {"title": f"Renamed {r.randint(0, 999)}"}]),
             "accept": {"time": x["clock"] and x["wasTime"] or "12:00", "accepted": "yes"}}[kind]
        if "time" in c and c["time"] and not x["wasDay"]: c["day"] = DAY(1)
        if x["open"]: c.pop("title", None)
        if not c: c = {"status": "Later"}
        return {"op": "update", "id": x["id"], "changes": c, "was": {k: v for k, v in was.items() if k in c}}

    def test_a_change_looks_the_same_before_and_after_the_mac_has_it(self):
        days, now = [], datetime.now().timestamp()
        for n in range(MANY):
            r = random.Random(n); self.start(n); self.notes(r); days.append((n, r, self.v, self.p, self.events))
        before = [p.copy() for *_, p, _ in days]; plans = drawn([{"state": json.dumps(s), "waiting": "[]", "now": now * 1000} for s in before])
        cases, done = [], []
        for (n, r, v, p, _), s, plan in zip(days, before, plans):
            waiting, used = [], set()
            for m in range(r.randint(1, 4)):  # each on its own task, as the phone would have them while the Mac is asleep
                op = self.press(r, s, plan)
                if op.get("id") in used: continue
                used.add(op.get("id") or m); waiting.append({"key": f"phone-{n:04}-{m:04}", "ops": [op], "at": now - r.choice([0, 60, 3000])})
            held = json.dumps(waiting)
            cases.append({"state": json.dumps(s), "waiting": held, "now": now * 1000}); said = []
            for w in waiting:
                try: p.change({**w})
                except server.Bad as e: said.append(str(e))
            after = json.dumps(p.copy())
            cases += [{"state": after, "waiting": "[]", "now": now * 1000}, {"state": after, "waiting": held, "now": now * 1000}]; done.append((n, waiting, said))
        looks, odd = [shown(x) for x in drawn(cases)], []
        for k, (n, waiting, said) in enumerate(done):
            held, after, late = looks[3 * k:3 * k + 3]
            if said: odd.append((n, "refused", said, waiting)); continue
            self.assertEqual(after, late, f"day {n}: the answer got lost and the change shows twice: {waiting}")
            diff = {x: (sorted(set(map(str, held[x])) - set(map(str, after[x]))), sorted(set(map(str, after[x])) - set(map(str, held[x])))) for x in held if held[x] != after[x]}
            if diff: odd.append((n, diff, waiting))
        self.assertEqual(len(odd), 0, "\n\n".join(str(o)[:1500] for o in odd[:3]))


if __name__ == "__main__": unittest.main()
