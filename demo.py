"""Shows Planner with a made-up week, and touches nothing of yours. Run with: python3 demo.py [--port 8016]. Everything in it is gone when you press Control-C."""
import argparse, json, signal, subprocess, sys, tempfile, time, urllib.request, webbrowser
from datetime import date, timedelta
from pathlib import Path

HERE, TODAY = Path(__file__).resolve().parent, date.today()
day = lambda n: (TODAY + timedelta(n)).isoformat()

PLANS = [  # title, area, project, day, time, minutes, more
    ("Finish lab report", "Classes", "BIO 110", 0, "15:00", 90, {"due": day(1), "accepted": "yes"}),
    ("Read chapter 4", "Classes", "HIST 105", 0, "19:30", 45, {"due": day(2)}),
    ("Problem set 3", "Classes", "MATH 120", 1, "14:00", 120, {"due": day(4)}),
    ("Outline the essay", "Classes", "HIST 105", 2, "13:00", 60, {"due": day(6)}),
    ("Study for the midterm", "Classes", "MATH 120", 3, "16:00", 90, {"due": day(8)}),
    ("Fix the sign-up page", "Projects", "Recipe App", 0, "20:30", 60, {"status": "In progress"}),
    ("Write the first tests", "Projects", "Recipe App", 2, "", 60, {}),
    ("Order sensors", "Projects", "Weather Station", 1, "", 15, {}),
    ("Solder the board", "Projects", "Weather Station", 5, "", 120, {"status": "Later"}),
    ("Update my resume", "Internships", "", 1, "17:00", 45, {"due": day(5)}),
    ("Tutor Sam", "Tutoring", "Sam", 3, "18:00", 60, {"repeat": "Weekly", "accepted": "yes"}),
    ("Gym", "Lifestyle", "Gym", 0, "08:00", 60, {"repeat": "Every 3 days", "accepted": "yes"}),
    ("Call grandma", "Personal", "", 2, "18:30", 30, {}),
    ("Buy groceries", "Personal", "", 1, "", 30, {}),
]
EVENTS = [(0, "10:00", "11:15", "BIO 110 lecture", "School"), (0, "12:00", "13:00", "Lunch with Alex", "Personal"), (1, "09:30", "10:45", "MATH 120 lecture", "School"), (1, "12:30", "13:20", "HIST 105 seminar", "School"),
          (2, "10:00", "11:15", "BIO 110 lecture", "School"), (3, "09:30", "10:45", "MATH 120 lecture", "School"), (3, "19:30", "21:00", "Movie night", "Personal")]


def fill(notes, data):
    (notes / "Open Work/Open Items").mkdir(parents=True); plans = notes / "Open Work/Planner Items"; plans.mkdir(); data.mkdir()
    for p in ("Recipe App", "Weather Station"): (notes / ("Software Projects" if p == "Recipe App" else "Engineering Projects") / p).mkdir(parents=True)
    for title, area, project, n, at, minutes, more in PLANS:
        f = {"type": "plan-item", "status": "To do", "area": area, "project": project, "day": day(n), "time": at, "minutes": minutes, **more}
        (plans / f"{title}.md").write_text("---\n" + "".join(f"{k}: {json.dumps(v) if ':' in str(v) else v}\n" for k, v in f.items()) + "---\n")
    cals = [{"id": c, "title": c, "source": "Made up", "extra": False, "color": x, "writable": False} for c, x in (("School", "#3f7fbf"), ("Personal", "#b0679b"))]
    (data / "calendar.json").write_text(json.dumps({"status": "ok", "calendars": cals, "events": [
        {"id": f"e{i}", "title": t, "start": f"{day(n)}T{a}", "end": f"{day(n)}T{b}", "allDay": False, "calendar": c, "free": False, "declined": False, "place": ""} for i, (n, a, b, t, c) in enumerate(EVENTS)]}))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__); p.add_argument("--port", type=int, default=8016); p.add_argument("--no-open", action="store_true"); a = p.parse_args()
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))  # so closing it any way still clears the made-up notes
    signal.signal(signal.SIGHUP, lambda *_: sys.exit(0))
    with tempfile.TemporaryDirectory(prefix="planner-demo-") as t:
        t = Path(t); fill(t / "notes", t / "data"); url = f"http://127.0.0.1:{a.port}"
        s = subprocess.Popen([sys.executable, str(HERE / "server.py"), "--vault", str(t / "notes"), "--data", str(t / "data"), "--port", str(a.port), "--phone-port", str(a.port + 2), "--helper", "/nowhere", "--claude", str(t / "none"),
                              "--talks", str(t / "none"), "--door", str(t / "none"), "--no-google", "--no-notice"])
        try:
            for _ in range(80):
                try: urllib.request.urlopen(url + "/api/ping", timeout=1).read(); break
                except OSError: time.sleep(.1)
                if s.poll() is not None: raise SystemExit(1)
            print(f"A made-up week is at {url}. Press Control-C to end it.", flush=True)
            if not a.no_open: webbrowser.open(url)
            s.wait()
        except KeyboardInterrupt: pass
        finally: s.terminate(); s.wait()
