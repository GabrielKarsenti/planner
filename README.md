# Planner

A planner for the Mac and iPhone that keeps every plan as a plain Markdown note. The server runs on your own Mac, and only that Mac can open the page.

## What it does

- **Type or say a plan.** “Problem set due Friday” becomes a task with a due date. Said out loud, a whole week becomes a list to check first.
- **Find the time.** It reads the Mac's calendar and suggests hours that are free. A plan only goes on the calendar once you accept its time.
- **Replan by itself.** Early each morning, whatever wasn't done moves to today, and what can wait moves to a day with room. Every move can be undone.
- **Collect school work.** Assignments from Canvas and Gradescope turn into tasks. You sign in on the real sites, in a window of the app.
- **Hand tasks over.** A task can start a chat with Claude, and a chat that needs an answer becomes a task.
- **Notice finished work.** A small model on the Mac checks off what you finished, and asks when it isn't sure.
- **iPhone app and widgets.** The app talks to your own Mac over Tailscale and stays off until you set it up.

## Run it

It needs macOS, the system's Python 3, Node, and a notes folder with an `Open Work` folder in it.

```bash
cd web && npm install && npm run build && cd ..
app/build.sh
python3 server.py --vault ~/Documents/Notes --canvas https://canvas.example.edu
```

Then open http://127.0.0.1:8015. `app/build.sh` makes the Mac app, which reads the calendar and opens the school sites. It signs with your own Apple Development certificate.

Voice and the noticing use models kept by two other apps on the Mac, Speaky and [Swoop](https://github.com/the ownerKarsenti/Swoop). The rest works without them.

For the iPhone app, make `iPhone/Local.xcconfig` with your own values:

```
PLANNER_ID = com.example.planner
DEVELOPMENT_TEAM = YOURTEAMID
PLANNER_MAC = your-mac.your-tailnet.ts.net
```

## Parts

| Folder or file | What it is |
| --- | --- |
| `server.py` | The server: notes, plans and the page |
| `gcal.py`, `organize.py`, `school.py` | Calendar, daily replanning, school work |
| `chats.py`, `handoff.py`, `notice.py` | Chats that need you, tasks sent out, finished work |
| `voice.py`, `brain.py` | Speech and the model that sorts it |
| `web/` | The page, in React and TypeScript |
| `app/` | The Mac app, in Swift |
| `iPhone/` | The iPhone app and its widgets, in SwiftUI |

## Tests

```bash
for t in test_*.py; do python3 $t; done
cd web && npx vitest run
```

## License

Planner is under the [MIT license](LICENSE). The Figtree font in `iPhone/Both/` keeps its own license, the SIL Open Font License 1.1.
