"""Turns Claude chats that need the owner into to-dos. A chat that stopped to ask something gets one, in its own section, and it's checked off once the chat is answered.
A chat that already has an Open Work note or a plan of its own doesn't get a second one."""
import json, re, time
from datetime import date

WAIT, OLD = 10 * 60, 14 * 24 * 3600  # not while he's still in the chat, and not for questions he left weeks ago
SMALL = re.compile(r"archive (this|the) chat|within \d+ (second|minute)s", re.I)  # nothing to come back for
squash = lambda s: re.sub(r"[^a-z0-9]", "", s.lower())


def wording(chat):
    """The to-do's name, and the chat's whole question when the name doesn't already say it."""
    ask = " ".join(chat["note"].split()).rstrip(".")
    ask = re.sub(r"^say (?=(yes|no|when|whether|if|which)\b)", "tell Claude ", re.sub(r"^say so to ", "tell Claude to ", ask, flags=re.I), flags=re.I)
    said = ask[:1].upper() + ask[1:]
    if "?" in ask or len(ask) > 80: return f"Answer Claude in “{chat['title'][:60].strip()}”", said
    return said, ""


class ChatTodos:
    def __init__(self, vault, sections, data, lock, load, write):
        self.vault, self.sections, self.file, self.lock, self.load, self.write = vault, sections, data / "chats.json", lock, load, write

    def place(self, chat, tabs):
        if chat["tab"] == "School": return "Classes", next((c for c in self.vault.courses() if squash(c) in squash(chat["title"])), "")
        t = next((t for t in tabs if t["name"] == chat["tab"]), None)
        return (t["area"], t["project"]) if t else ("Personal", "")

    def match(self, now=None):
        """Makes, rewords and checks off to-dos until they match the chats. Returns how many changed."""
        now, tabs, chats, n = now or time.time(), self.sections.tabs(), {c["id"]: c for c in self.sections.talks()}, 0
        if not chats: return 0  # Claude's files can't be read right now
        with self.lock:
            made = was = self.load("chats.json", {})
            made, items = json.loads(json.dumps(was)), {i["id"]: i for i in self.vault.items()}
            for id_, m in made.items():
                item, c = items.get(m["item"]), chats.get(id_)
                if not item or item["status"] == "Done": continue
                if any(i["chat"] == item["chat"] and i["id"] != item["id"] and i["status"] != "Done" for i in items.values()) and item["title"] == m["title"] and not (item["day"] or item["notes"]):
                    self.vault.delete({"id": item["id"]}); items.pop(item["id"]); n += 1  # the chat wrote its own note, which says more
                elif not c or not c["asks"]:
                    self.vault.update({"id": item["id"], "changes": {"status": "Done"}}); item["status"] = "Done"; n += 1
                elif c["note"] != m["ask"] and item["title"] == m["title"]:  # his own wording stays
                    title, more = wording(c)
                    path = self.vault.update({"id": item["id"], "changes": {"title": title, "next": more}})[2]
                    if path.name != item["id"].split("/", 1)[1]: self.vault.renamed({item["id"]: self.vault.key(path)})
                    made[id_] = {"ask": c["note"], "item": self.vault.key(path), "title": title}; n += 1
            for c in chats.values():
                age = now - c["last"] / 1000
                if not c["asks"] or not WAIT <= age <= OLD or SMALL.search(c["note"]) or made.get(c["id"], {}).get("ask") == c["note"]: continue
                if any(i["chat"].split("?")[0] == c["link"] and (i["status"] != "Done" or i["saved"] > c["last"]) for i in items.values()): continue
                (area, project), (title, more) = self.place(c, tabs), wording(c)
                path = self.vault.create({"fields": {"title": title, "next": more, "area": area, "project": project, "minutes": 5, "chat": c["link"]}}, source="claude")[2]
                made[c["id"]] = {"ask": c["note"], "item": self.vault.key(path), "title": title}; n += 1
            if made != was: self.write(self.file, json.dumps(made, indent=1, ensure_ascii=False).encode())
        return n

    def keep_matched(self):
        while True:
            try: self.match()
            except Exception as e: print("Chats to to-dos:", type(e).__name__, e, flush=True)
            time.sleep(60)
