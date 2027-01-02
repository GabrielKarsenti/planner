# Planner

A planner for your Mac that keeps every plan as a plain text note. It runs on your own computer. There's no account, and your plans stay in a folder you own.

![A made-up week in Planner](docs/week.png)

## Get it

You need a Mac. Open Terminal (press ⌘ Space and type “Terminal”), paste this and press Return:

```bash
git clone https://github.com/GabrielKarsenti/planner.git ~/Planner && ~/Planner/setup.sh
```

It checks your Mac, makes a folder for your notes, builds the Mac app and opens the planner at http://127.0.0.1:8015. If the Mac asks to install the Command Line Tools, press Install, wait for it to finish, and paste the line again.

**Would you rather have an AI do it?** [Set up Planner with Claude or ChatGPT](SETUP%20WITH%20AI.md) has a message to copy.

**Only looking?** This opens a made-up week and touches nothing of yours:

```bash
git clone https://github.com/GabrielKarsenti/planner.git ~/Planner && python3 ~/Planner/demo.py
```

## What it does

- **Type a plan the way you'd say it.** “Problem set due Friday” becomes a task with a deadline. “Gym every 3 days at 6pm” repeats.
- **Finds the time.** It reads your Mac's calendar and suggests hours that are free.
- **Only adds what you accept.** A plan goes on your calendar after you accept its day and time, never before.
- **Replans by itself.** Each day, what wasn't done moves to today, and what can wait moves to a day with room. Every move can be undone.
- **Collects school work.** Assignments from Canvas and Gradescope become tasks. You sign in on the real sites, in a window of the app, and no password is kept.
- **Works with AI.** Your plans are text files, so Claude or ChatGPT can read and add them. A task can also open a Claude chat.

## What works on which Mac

| Part | What it needs |
| --- | --- |
| The planner, typed plans, replanning | Any Mac with Apple's free Command Line Tools |
| Your calendar, Canvas and Gradescope | macOS 26 or later, for the Mac app that `setup.sh` builds |
| Smarter sorting of long typed lists | Apple Intelligence turned on. Without it, simple rules do it. |
| The “Send to Claude” button | The Claude app |
| Planning out loud, noticing finished work | The Speaky and [Swoop](https://github.com/GabrielKarsenti/Swoop) apps and their models |
| The iPhone app | Xcode and Tailscale. See [the iPhone guide](docs/iPhone.md). |

Buttons for parts you don't have stay hidden.

## Set it up your way

Run `setup.sh` again any time. It never changes or deletes a note.

| To | Run |
| --- | --- |
| Keep notes in a folder you have, such as an Obsidian vault | `~/Planner/setup.sh --notes ~/MyVault` |
| Add your school's Canvas | `~/Planner/setup.sh --canvas canvas.yourschool.edu` |
| Start it when you log in | `~/Planner/setup.sh --login` |
| See what your Mac has | `~/Planner/setup.sh --check` |
| Get the newest version | `git -C ~/Planner pull && ~/Planner/setup.sh` |
| Take it off | `~/Planner/setup.sh --remove`. Your notes stay. |

In the planner, the button at the top right sets your hours, calendars, Canvas address and which pages show. To give a project its own board, make a folder for it in your notes, such as `Software Projects/My App` or `Engineering Projects/Robot`, and use that name as a task's project.

To open it later, double-click `Start Planner` in the `Planner` folder, or open Planner from `Applications` in your home folder.

## If something goes wrong

- **It didn't start.** The reason is at the end of `~/Library/Logs/Planner.log`.
- **No calendar.** Open System Settings, Privacy & Security, Calendars, and turn on Planner.
- **“Can't find your notes”.** The folder moved. Put it back, or run `setup.sh --notes` with the new place. Planner doesn't make an empty one, so it can't look as if your tasks are gone.
- **Still stuck?** Ask Claude or ChatGPT with [this guide](SETUP%20WITH%20AI.md), or open an issue.

## Privacy

The page answers only to your own Mac, at `127.0.0.1`. Planner sends nothing to its author and has no tracking. It goes online only to read Canvas and Gradescope after you sign in, and your Mac syncs its calendars as usual. If you ask an online AI about your plans, that company sees what you share.

## For developers

Python 3.9 with no packages, React and TypeScript for the page, and Swift for the Mac and iPhone apps. [AGENTS.md](AGENTS.md) explains the parts and the rules.

```bash
for t in test_*.py; do python3 "$t"; done
cd web && npm ci && npx vitest run && npm run build
```

Planner is under the [MIT license](LICENSE). The Figtree font keeps its own license, the SIL Open Font License 1.1.
