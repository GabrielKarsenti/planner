# Set up Planner with Claude or ChatGPT

An AI can install Planner for you, connect your calendar and school, and add your first plans. Pick the one you have.

| You have | What it can do |
| --- | --- |
| **Claude Code** (in the Claude app's Code tab, or in Terminal) | Do the whole setup on your Mac |
| **Codex** (OpenAI's coding agent, included with ChatGPT plans) | Do the whole setup on your Mac |
| **Claude or ChatGPT in a browser or on your phone** | Walk you through it, one step at a time |

## Claude Code or Codex

1. Get [Claude Code](https://claude.com/claude-code) or [Codex](https://openai.com/codex) and open it in your home folder.
2. Paste this message:

```
Set up Planner on this Mac for me: https://github.com/GabrielKarsenti/planner

1. Clone it to ~/Planner, and read AGENTS.md and setup.sh there before you run anything.
2. Run ./setup.sh --check and tell me in plain words what this Mac has and what's missing.
3. Ask me, in one message:
   - Should my notes go in a new folder, or one I already have, such as an Obsidian vault?
   - What is my school's Canvas address, if I want my assignments?
   - Should Planner start when I log in?
4. Run ./setup.sh with my answers. If it fails, read the error, fix it, and try again.
5. Check that http://127.0.0.1:8015/api/ping answers, then open http://127.0.0.1:8015.
6. Ask me what I have to do this week and add it, the way AGENTS.md describes. Show me the list first.

Don't change or delete any notes I already have. Don't ask for my passwords: I'll sign in to sites myself.
```

3. When macOS asks whether Planner may use your calendar, press **Allow Full Access**.

## Claude or ChatGPT in a browser

These can't touch your Mac, so they tell you what to do and you do it. Paste this:

```
Help me set up Planner on my Mac. I'm not a programmer. The instructions are at
https://github.com/GabrielKarsenti/planner (read the README, and ask me to paste it if you can't open it).

Give me one step at a time and wait for me to say how it went. Tell me where to click or what to
paste, and what I should see. If I get an error, I'll paste it, and you tell me the fix.
Don't ask me for passwords.
```

## Use it with AI every day

Your plans are text files, so an AI that can read your notes folder (Claude Code or Codex) can help with them. Open it in your notes folder and ask for things like:

- “Add these to my planner: essay draft due Thursday, call the dentist tomorrow, gym every 3 days at 6pm.”
- “Read this syllabus and add every deadline to my planner. Show me the list first.”
- “What's on my plate this week, and what should I do first?”
- “Move everything I have on Friday to next week.”

The first time, add this to your message so it knows the format: “Read ~/Planner/AGENTS.md first.” To make that stick, put the same line in a `CLAUDE.md` file (for Claude) or an `AGENTS.md` file (for Codex) in your notes folder.

New plans from an AI show up as suggestions. They go on your calendar only when you accept them in the planner.

## Change Planner itself

Open Claude Code or Codex in `~/Planner` and say what you want, such as “add a page for my volunteering” or “make the week start on Monday”. It reads `AGENTS.md` by itself. Ask it to run the tests before you use the result.

## Good to know

- **What the AI sees.** An online AI sees the notes it reads. Don't point it at a folder with things you want to keep private.
- **Say yes carefully.** These tools ask before they run commands. Read what they ask, and say no to anything you don't understand.
- **Nothing is lost easily.** Changes made on the page can be undone there. Changes an AI makes straight to the files can't, so ask it to show you the list first.
