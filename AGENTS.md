# For AI agents

Planner is a local planner for macOS. A Python server (`server.py`, standard library only, Python 3.9) reads and writes Markdown notes, and serves the built page from `dist/` at http://127.0.0.1:8015.

## Set it up for someone

1. `./setup.sh --check` says what the Mac has and changes nothing.
2. Ask where the notes should go, for their Canvas address, and whether it should start at login. Then run `./setup.sh` with `--notes`, `--canvas` and `--login` as needed. `./setup.sh --help` lists the rest.
3. `curl -s http://127.0.0.1:8015/api/ping` answers `{"planner": 2}` when it runs. The log is `~/Library/Logs/Planner.log`.
4. To restart it, run `pkill -f "$PWD/server.py"`, then `open "Start Planner.command"`.

Settings are in `~/Library/Application Support/Planner`: `setup.json` holds the notes folder, and `settings.json` the hours, calendars, pages and Canvas address. Never ask for or type a password. People sign in to Canvas and Gradescope in the app's own window, and answer macOS permission questions themselves.

`python3 demo.py` runs a made-up week on port 8016 and deletes it at the end. Use it to try things.

## Add or change plans

Each plan is one file in `Open Work/Planner Items` in the notes folder. The file's name is the title. The planner notices changes by itself.

```markdown
---
type: plan-item
status: To do
area: Classes
project: HIST 105
day: 2027-02-11
time: "15:30"
minutes: 60
due: 2027-02-12
repeat:
---

Anything worth remembering about it.
```

| Field | Values |
| --- | --- |
| `type` | Always `plan-item`. Without it the planner ignores the file. |
| `status` | `To do`, `In progress`, `Later`, `Tentative` or `Done` |
| `area` | `Classes`, `Internships`, `Tutoring`, `Projects`, `Lifestyle` or `Personal` |
| `project` | A class, project or student, or empty |
| `day`, `due` | `YYYY-MM-DD`, or empty. `day` is when to do it and `due` is the deadline. |
| `time` | 24-hour `"HH:MM"` in quotes, or empty |
| `minutes` | How long it takes, or empty for a guess |
| `repeat` | Empty, `Daily`, `Every 3 days`, `Weekdays`, `Weekly` or `Monthly` |

Rules:

- Look for a plan that already covers it before you make one.
- Show the person the list before you add several, and before you change or delete any.
- Never write `accepted`. Accepting puts a plan on their calendar, and only they do that, in the planner.
- Leave fields you don't know as they are. The planner adds some of its own, such as `done`, `took` and `next`.
- Prefer finishing a plan in the planner over editing `status`, because a repeating plan moves to its next day there.

## Change the code

| Part | What it is |
| --- | --- |
| `server.py`, `notes.py` | Notes, changes, undo and the page's requests |
| `organize.py` | The daily replanning |
| `gcal.py`, `school.py` | Calendar, and Canvas and Gradescope |
| `chats.py`, `handoff.py`, `sections.py` | The Claude app: its sections, its chats, and tasks sent to it |
| `voice.py`, `brain.py`, `notice.py` | Speech, the model that sorts it, and finished work it notices |
| `phone.py` | The iPhone app's own, separate door |
| `web/` | The page, in React and TypeScript, built into `dist/` |
| `app/` | The Mac app, in Swift |
| `iPhone/` | The iPhone app and widgets, in SwiftUI |

These always hold:

- A note is never lost, repeated or overwritten by accident. Every write goes through `notes.write` and can be undone.
- Only accepted plans go on the calendar, always at a set time.
- The server listens on 127.0.0.1 only. Never open it to the network or the internet.
- No Python packages. Python 3.9 has to run it.

Then check your work:

- `for t in test_*.py; do python3 "$t"; done`
- In `web`: `npm ci`, `npx tsc --noEmit`, `npx vitest run`, and `npm run build`, which updates `dist/`. Commit `dist/` too, because people run it without Node.
- After a change in `web/src/lib`, also `npm run phone`, so the iPhone app follows the same rules.
- Tests use made-up notes. Never test on someone's real notes or calendar.
