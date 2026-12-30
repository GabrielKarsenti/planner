"""Keeps the to-do list true to what the owner really did. Every minute it looks for new activity: his chats with Claude and Codex, and what he
asked Swoop. A model on this Mac (Qwen, in voice.py's helper with no network) reads what's new. Open to-dos it shows as finished are checked off
with the time they ended, and finished work that was never a to-do is added as done. What it can't be sure of becomes a question he answers
with one press. The model only runs when something is new, and is let go
about half a minute later. It has to quote the record and pass a second, stricter look, and nothing is ever checked off twice by itself.
"""
import importlib.util, json, re, time
from datetime import datetime
from pathlib import Path
from queue import Empty
from voice import QUIET

HOME = Path.home()
EVERY, SETTLED, LONGEST = 60, 150, 900  # seconds: between looks, how long a chat has to be quiet, and how long a busy one can wait
MOST = 7000  # characters of a record the model reads at once
COMMON = set("a an and are as at be by for from get go has have his how if in into is it its let make new not of on one or out see so that the then this to try up use was what when with you your claude swoop codex chatgpt done".split())

def words(t): return {w[:6] for w in re.findall(r"[a-z0-9]{3,}", (t or "").lower()) if w not in COMMON}
def plain(t): return re.sub(r"[^a-z0-9]+", " ", (t or "").lower()).strip()
def name(i): return i["next"] if i["kind"] == "open" and i["next"] else i["title"]
def alike(a, b):
    a, b = words(a), words(b)
    return len(a & b) / max(1, len(a), len(b))

def cut(t, n):
    t = (t or "").strip()
    return t if len(t) <= n else t[:int(n * .6)].rstrip() + " … " + t[-int(n * .4):].lstrip()

def quoted(proof, lines):
    """The line a quote comes from, or None. A model that makes up its proof doesn't get to check anything off."""
    p = plain(proof)
    if len(p) < 8: return None
    exact = [l for l in lines if p in plain(l[2])]
    if exact: return exact[-1]
    w = p.split(); near = [(sum(x in set(plain(l[2]).split()) for x in w) / len(w), n) for n, l in enumerate(lines)]
    best = max(near, default=(0, 0))
    return lines[best[1]] if len(w) >= 5 and best[0] >= .85 else None

def shown(lines):
    """The record as the model sees it, the newest lines if it's long."""
    out, left = [], MOST
    for at, who, text in reversed(lines):
        l = f"[{datetime.fromtimestamp(at):%H:%M}] {who}: {cut(text, 1800)}"
        if out and len(l) > left: break
        out.append(l); left -= len(l)
    return "\n".join(reversed(out))

def spent(lines):
    """A guess at his own minutes: the gaps between his messages, where a long one counts as ten minutes."""
    at = [l[0] for l in lines if l[1].startswith("You")]
    m = sum(min(b - a, 600) for a, b in zip(at, at[1:])) / 60 + 5
    return int(min(120, max(5, round(m / 5) * 5)))


class Chats:
    """What was said in the chats on this Mac, read by the vault's own chat tool, which also takes out passwords and codes."""
    def __init__(self, vault): self.tool, self.at, self.kept = vault / "Vault System/Tools/chat_index.py", 0, {}

    def load(self):
        st = self.tool.stat().st_mtime_ns
        if st != self.at:
            spec = importlib.util.spec_from_file_location("chat_index", self.tool); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
            self.i, self.at, self.kept = m, st, {}
        return self.i

    def since(self, start):
        """(key, title, link, messages) for each chat that changed after `start`. Messages are (time, who, text)."""
        i = self.load()
        for app, id, path, facts in i.sources():
            try:
                if Path(path).stat().st_mtime < start: continue
                c = self.kept.setdefault(id, {"said": []})
                i.read(path, c, i.claude_line if app == "Claude" else i.codex_line)
            except (OSError, ValueError, ImportError): continue
            c.update({k: v for k, v in facts.items() if k in ("title", "cwd", "via") and v})
            if i.left_out(c): continue
            yield id, c.get("title") or "a chat", facts.get("open") or "", [(m[2], "You" if m[0] == "me" else app, m[1]) for m in c["said"] if m[2]]


def swoop(path, safe, start):
    """What he asked Swoop. What Claude asked it isn't his doing."""
    try: entries = json.loads(path.read_text()).get("entries", [])
    except (OSError, ValueError, AttributeError): return []
    out = []
    for e in entries:
        try: at = datetime.fromisoformat(e["at"].replace("Z", "+00:00")).timestamp()
        except (KeyError, ValueError, TypeError, AttributeError): continue
        text, r = e.get("text") or "", e.get("reply")
        if at <= start or not text.strip() or text.startswith("Claude asked"): continue
        r = r.get("text") if isinstance(r, dict) else r
        out.append((at, "You asked Swoop" + (f" in {e['app']}" if e.get("app") else ""), safe(cut(text, 500)) + (f"\n  Swoop answered: {safe(cut(r, 300))}" if isinstance(r, str) and r else "")))
    return sorted(out)


class Notice:
    def __init__(self, vault, voice, data, lock, load, write, chats=None, journal=HOME / "Library/Application Support/Swoop/journal.json"):
        self.vault, self.voice, self.file, self.lock, self.write = vault, voice, data / "notice.json", lock, write
        self.chats, self.journal = chats or Chats(vault.root), journal
        self.saved, self.token, self.wake, self.looking = load("notice.json", {}), "", lambda: None, False
        self.saved.setdefault("since", time.time())  # it starts from now, not with years of old chats

    def save(self): self.write(self.file, json.dumps(self.saved, indent=1, ensure_ascii=False).encode())

    # ----- the model -----
    def ask(self, question):
        v = self.voice
        v.busy += 1
        try:
            v.ready_brain()
            with v.brain.lock: r = v.brain.ask(question, 180)
        except (OSError, ValueError, Empty, AttributeError) as e:
            v.brain.stop(); raise OSError(f"the model didn't answer ({type(e).__name__})")
        finally: v.busy -= 1; v.used = max(v.used, time.time() - QUIET + 30)  # it takes 6.7 GB, so it lets go after half a minute, unless he just used his voice
        if r.get("error"): raise ValueError(r["error"])
        return r

    # ----- what's new -----
    def fresh(self, now):
        """(key, where, link, all messages, the new ones) for everything he did that hasn't been read yet and has gone quiet."""
        marks = self.saved.setdefault("marks", {})
        for key, title, link, said in self.chats.since(self.saved["since"]):
            seen = marks.get(key, self.saved["since"]); new = [m for m in said if m[0] > seen]
            if not any(m[1] == "You" for m in said) or not new: continue
            quiet = now - new[-1][0]
            if new[-1][1] == "You" and quiet < 1800 or quiet < SETTLED and now - new[0][0] < LONGEST: continue  # still being answered
            before = [m for m in said if m[0] <= seen][-2:]
            yield key, f"his chat “{title}”", link, before + new, new
        seen = marks.get("swoop", self.saved["since"])
        try: safe = self.chats.load().safe
        except (OSError, AttributeError, ImportError, SyntaxError): return  # nothing that could hold a code is read without it
        new = swoop(self.journal, safe, seen)
        if new and (now - new[-1][0] >= SETTLED or now - new[0][0] > LONGEST):
            for n in range(0, len(new), 10): yield "swoop", "what he asked Swoop, the assistant on his Mac", "", new[n:n + 10], new[n:n + 10]

    def could_be(self, items, link, title, lines, tried=False):
        """The open to-dos this record could be about. Assignments, exams and repeating plans have their own ways of being finished."""
        mine, seen, text = self.saved.get("mine", {}), self.saved.get("open") or {}, title + " " + " ".join(l[2] for l in lines)
        found, has = [], words(text)
        for i in items:
            if i["status"] in ("Done", "Later") or i["repeat"] or i["split"] or i["source"] or i["id"] in mine: continue
            if seen.get(i["id"], [0])[0] > lines[-1][0]: continue  # a to-do can't be finished by what happened before it was on the list
            w = words(name(i)); hit = len(w & has) / max(1, len(w))
            if link and i["chat"] == link: hit += 1
            if i["project"] and plain(i["project"]) in plain(text): hit += .3
            if tried and i["project"] == "Swoop" and i["kind"] == "open": hit += 2  # nearly all of these ask him to try something with it
            if hit >= .4: found.append((hit, i))
        return [i for _, i in sorted(found, key=lambda f: -f[0])[:16]]

    # ----- reading one record -----
    def read(self, key, where, link, lines, new, items):
        """The changes one record calls for: to-dos to check off, and work to add. `told` also has the ones to ask him about."""
        tried = key == "swoop"
        tasks, record, ops, told = self.could_be(items, link, where, lines, tried), shown(lines), [], []
        if tried and not tasks: return ops, told
        r = self.ask({"record": record, "where": where, "tried": tried, "tasks": [f"{name(i)}" + (f" ({i['project']})" if i["project"] else "") for i in tasks]})
        for f in r.get("finished", []):
            n = f.get("task", 0) - 1
            at = quoted(f.get("proof"), new)
            if not 0 <= n < len(tasks) or not at or any(o.get("id") == tasks[n]["id"] for o in ops): continue
            i = tasks[n]
            if (self.saved.get("open") or {}).get(i["id"], [0])[0] > at[0]: continue
            # Small models are too quick to see a match in what he asked Swoop, and in what an AI says in some other chat. So those are only questions.
            sure = not tried and (at[1].startswith("You") or link and i["chat"] == link)
            check = self.ask({"record": record, "where": where, "task": name(i) + (f"\nIts notes: {cut(i['notes'], 900)}" if i["notes"] else "")})
            if not check.get("done") or plain(check.get("left")) not in ("nothing", "none", ""): continue
            end = datetime.fromtimestamp(at[0])
            if not sure:
                if i["id"] not in self.saved.get("asked", {}): told.append({"id": i["id"], "title": name(i), "why": cut(f["proof"], 200), "how": "maybe", "done": end.date().isoformat(), "ended": f"{end:%H:%M}", "took": i["minutes"] or 15})
                continue
            ops.append({"op": "update", "id": i["id"], "changes": {"status": "Done", "done": end.date().isoformat(), "ended": f"{end:%H:%M}", **({} if i.get("took") else {"took": i["minutes"] or 15, "took_by": "estimate"})}})
            told.append({"id": i["id"], "title": name(i), "why": cut(f["proof"], 200), "how": "checked"})
        w = r.get("work") or {}; title, at = (w.get("title") or "").strip(" ."), quoted(w.get("proof"), new)
        if w.get("complete") and title and at and not ops:
            end = datetime.fromtimestamp(at[0]); day = end.date().isoformat()
            had = self.saved.setdefault("added", {}).get(key)
            old = next((i for i in items if had and i["id"] == had["id"] and i["done"] == day), None)
            if old: ops.append({"op": "update", "id": old["id"], "changes": {"ended": f"{end:%H:%M}", "took": spent([l for l in lines if l[0] >= had["from"]]), "took_by": "estimate"}})  # the same chat went on, so it's still one line on the list
            elif not any(link and i["chat"] == link and i["done"] == day for i in items) and not any(alike(title, t) >= .6 for i in items if i["done"] == day or i["status"] != "Done" for t in (i["title"], i["next"])):
                project = next((p for p in self.vault.projects() + self.vault.courses() if plain(p) and plain(p) in plain(title + " " + where)), "")
                ops.append({"op": "create", "fields": {"title": title, "area": self.vault.area(project) if project else "Projects", "project": project, "status": "Done", "day": day, "minutes": spent(new), "done": day, "ended": f"{end:%H:%M}", "took": spent(new), "took_by": "estimate", "notes": f"Added by the planner from {where}."}})
                told.append({"id": "", "title": title, "why": cut(w["proof"], 200), "how": "added", "key": key, "from": new[0][0]})
        return ops, told

    def run(self, now=None):
        """Reads what's new. Returns how many notes changed."""
        now, count = now or time.time(), 0
        self.ended()
        for key, where, link, lines, new in list(self.fresh(now)):
            with self.lock: items = self.vault.items()
            if not items: return count  # the notes can't be read right now
            try: ops, told = self.read(key, where, link, lines, new, items)
            except ValueError as e: print("Noticing:", e, flush=True); ops, told = [], []  # this record can't be read, and never will be
            with self.lock:
                still = {i["id"]: i["status"] for i in self.vault.items()}
                keep = [o for o in ops if o["op"] == "create" or still.get(o["id"]) and (still[o["id"]] != "Done" or "status" not in o["changes"])]  # he may have changed it meanwhile
                maybe = [t for t in told if t["how"] == "maybe" and still.get(t["id"]) not in (None, "Done")]
                if maybe: self.saved["maybe"] = [*maybe, *(m for m in self.saved.get("maybe", []) if m["id"] not in {t["id"] for t in maybe})][:20]
                told = [t for t in told if t["how"] == "added" or t["how"] == "checked" and any(o.get("id") == t["id"] for o in keep)]
                if keep:
                    r = self.vault.change(keep); count += len(keep)
                    for o, id in zip(keep, r["ids"]):
                        if o["op"] == "create":
                            t = next(t for t in told if t["how"] == "added"); t["id"] = id
                            self.saved.setdefault("added", {})[t.pop("key")] = {"id": id, "from": t.pop("from")}
                    if told:
                        self.token = r["undo"]; self.saved["mine"] = {**self.saved.get("mine", {}), **{t["id"]: round(now) for t in told}}
                        self.saved["last"] = {"at": round(now), "items": told}
                        self.saved["log"] = [*self.saved.get("log", []), *({"at": round(now), "where": where, **t} for t in told)][-200:]
                self.saved["marks"][key] = new[-1][0]; self.save()
            if keep: self.wake()
        old = now - 14 * 86400
        self.saved["marks"] = {k: t for k, t in self.saved.get("marks", {}).items() if t > old}
        self.saved["since"] = max(self.saved["since"], old); self.saved["looked"] = round(now)
        return count

    def ended(self):
        """A note that was checked off anywhere else, by a chat or in Obsidian, gets the time it happened."""
        with self.lock:
            items = self.vault.items()
            was, today = self.saved.get("open"), datetime.now().date().isoformat()
            # Each open to-do with when it first said what it says now. The ones from before this began count as old.
            is_open = {i["id"]: was[i["id"]] if was and was.get(i["id"], [0, ""])[1] == name(i) else [round(time.time()) if was is not None else 0, name(i)] for i in items if i["status"] != "Done"}
            for i in items if was is not None else []:
                if i["status"] != "Done" or i["id"] not in was or i.get("ended") or i["repeat"] or i.get("took") == 0: continue
                if "not needed any more" in i["notes"].lower(): continue  # dropped, not done
                at = datetime.fromtimestamp((self.vault.folder(i["kind"]) / i["id"].split("/", 1)[1]).stat().st_mtime)
                if at.date().isoformat() == today and i["done"] in ("", today): self.vault.update({"id": i["id"], "changes": {"done": today, "ended": f"{at:%H:%M}"}})
            if is_open != was: self.saved["open"] = is_open; self.save()

    def answer(self, b):
        """What he said to “Did you do this?”. It's asked once for each to-do."""
        with self.lock:
            m = next((m for m in self.saved.get("maybe", []) if m["id"] == b.get("id")), None)
            if not m: return {}
            r = {}
            if b.get("yes") is True: r = self.vault.change([{"op": "update", "id": m["id"], "changes": {"status": "Done", "done": m["done"], "ended": m["ended"], "took": m["took"], "took_by": "estimate"}}])
            self.saved["maybe"] = [x for x in self.saved["maybe"] if x is not m]; self.saved["asked"] = {**self.saved.get("asked", {}), m["id"]: round(time.time())}; self.save()
            return r

    def questions(self, items):
        """The newest three it isn't sure of, for two days, while they're still open."""
        still, soon = {i["id"] for i in items if i["status"] != "Done"}, datetime.fromtimestamp(time.time() - 2 * 86400).date().isoformat()
        return [{k: m[k] for k in ("id", "title", "why", "done", "ended")} for m in self.saved.get("maybe", []) if m["id"] in still and m["done"] >= soon][:3]

    def state(self, items=()):
        """What it did last, for the line above the list, for half a day or until it's undone."""
        last = self.saved.get("last") or {}
        if self.token and self.token not in self.vault.undo: self.token = ""; self.saved["last"] = last = {}; self.save()
        if time.time() - last.get("at", 0) > 43200: last = {}
        return {"items": [{k: t[k] for k in ("id", "title", "why", "how")} for t in last.get("items", [])], "undo": self.token if last else "", "maybe": self.questions(items)}

    def keep_noticing(self):
        while True:
            try: self.run()
            except Exception as e: print("Noticing:", type(e).__name__, e, flush=True)
            time.sleep(EVERY)
