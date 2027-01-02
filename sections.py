"""The project tabs and their Claude chats. Tabs are the sidebar sections in the Claude app, in the same order. Both are read from Claude's own files, which are never changed."""
import json, os, threading
from pathlib import Path
from notes import write

CONFIG = Path.home() / "Library/Application Support/Claude/claude_desktop_config.json"
SAME = {"Minecraft": "Minecraft Seed Hunting", "Website": "Website and Resume", "Internships": "Internship Search", "Laptop Cooling Sleeve": "Cooling Laptop",
        "Codex": "Information and Optimization", "Coding Tools and Guides": "Information and Optimization", "Obsidian": "Information and Optimization", "Mac setup": "Information and Optimization"}
LINK = "claude://claude.ai/epitaxy/"
BROAD = {"Information and Optimization", "New Projects", "Other"}  # a chat's own section says more than these do
FOLDERS = {"Software Projects": "software", "Engineering Projects": "engineering", "Professional": "professional", "New Projects": "new", "Lifestyle": "lifestyle"}  # each page of the planner is one top folder in Obsidian
NAMED = {"Cooling Laptop": "engineering", "Website and Resume": "professional", "Internship Search": "professional", "Tutoring": "tutoring", "New Projects": "new", "Lifestyle": "lifestyle"}  # tabs whose folder has another name, or none
LAST = ["Internship Search", "Tutoring", "New Projects", "Lifestyle", "Other"]


def files(folder):
    """Claude's file for each chat. They sit two folders down. This runs on every look, so it stays away from the slower glob."""
    def folders(d):
        try:
            with os.scandir(d) as found: return [f.path for f in found if f.is_dir()]
        except OSError: return []
    for d in [b for a in folders(folder) for b in folders(a)]:
        try: names = os.listdir(d)
        except OSError: continue
        yield from (os.path.join(d, n) for n in names if n.startswith("local_") and n.endswith(".json"))


class Sections:
    def __init__(self, vault, saved, config=CONFIG):
        self.vault, self.saved, self.config, self.at, self.names, self.chats = vault, saved, Path(config), None, [], {}
        self.folder, self.read, self.lock = self.config.parent / "claude-code-sessions", {}, threading.Lock()

    def refresh(self):
        """Reads the sections again when Claude's file changed. If it can't be read, the last good copy stays."""
        try:
            at = self.config.stat().st_mtime_ns
            if at == self.at: return
            prefs = json.loads(self.config.read_text())["preferences"]["epitaxyPrefs"]
            key, book = max(prefs["dframe-group-scopes"].items(), key=lambda kv: len(kv[1].get("groups", [])))
            names = {g["id"]: g["name"].strip() for g in book["groups"] if g.get("name", "").strip()}
            order = {s["id"]: s.get("order", 999) for s in prefs.get("dframe-code-sections", {}).get(key, {}).get("sections", [])}
            if not names: return
            self.names = [names[i] for i in sorted(names, key=lambda i: order.get(i, 999))]
            self.chats = {chat.split(":", 1)[1]: names[g] for chat, g in book.get("assignments", {}).items() if g in names and ":" in chat}
            self.at = at
            write(self.saved, json.dumps(self.names).encode())
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            if not self.names:
                try: self.names = [n for n in json.loads(self.saved.read_text()) if isinstance(n, str)]
                except (OSError, ValueError): self.names = []

    def group(self, name):
        return NAMED.get(name) or next((page for folder, page in FOLDERS.items() if (self.vault / folder / name).is_dir()), "rest")

    def talk(self, path):
        """The few facts a board shows about one chat: its name, when it was last used, and Claude's one-line status. The conversation itself is never read."""
        c = json.loads(path.read_text())
        if c.get("isArchived") or not c.get("title") or c["title"].lower().startswith("btw"): return None  # side chats belong to another chat
        now = c.get("postTurnSummary") if isinstance(c.get("postTurnSummary"), dict) else {}
        asks = str(now.get("needs_action") or "")
        return {"id": c["sessionId"], "title": str(c["title"])[:200], "last": int(c.get("lastActivityAt") or c.get("createdAt") or 0), "asks": bool(asks), "note": (asks or str(now.get("status_detail") or ""))[:240]}

    def talks(self):
        """The open chats in every section, latest first. A chat is read again only when its file changed."""
        with self.lock:
            fresh = {}
            for path in files(self.folder):
                try:
                    at = os.stat(path).st_mtime_ns
                    old = self.read.get(path)
                    fresh[path] = old if old and old[0] == at else (at, self.talk(Path(path)))
                except (OSError, ValueError, KeyError, TypeError, AttributeError):  # half written; keep the last good copy
                    if path in self.read: fresh[path] = self.read[path]
            self.read = fresh
        rows = [{**c, "tab": self.chats[c["id"]], "link": LINK + c["id"]} for _, c in fresh.values() if c and c["id"] in self.chats]
        return sorted(rows, key=lambda c: -c["last"])

    def tabs(self, used=()):
        """Every tab, with the area and project a new card there gets. A project folder in the vault gets a tab too once a note uses it."""
        self.refresh()
        out = []
        own = [n for n in self.names if n != "School"] + [n for n in LAST if n not in self.names]
        for name in own + sorted({n for n in used if n and SAME.get(n, n) not in own and self.group(n) != "rest"}):
            group = self.group(name)
            area = {"Internship Search": "Internships", "Tutoring": "Tutoring", "Other": "Personal"}.get(name, "Lifestyle" if group == "lifestyle" else "Projects")
            out.append({"name": name, "group": group, "area": area, "project": "Laptop Cooling Sleeve" if name == "Cooling Laptop" else name if name not in LAST else ""})
        return out

    def of(self, item, names):
        """The tab a note belongs to. Class work has its own page."""
        if item["area"] == "Classes": return ""
        label = item["project"]
        name = SAME.get(label, label)
        if name not in names: name = {"Internships": "Internship Search", "Tutoring": "Tutoring", "Lifestyle": "Lifestyle", "Personal": "Other"}.get(item["area"], "New Projects")
        if name in BROAD and item["kind"] == "open":
            chat = self.chats.get(item["chat"].split("?")[0].rstrip("/").rsplit("/", 1)[-1])
            if chat in names: return chat
        return name
