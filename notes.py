"""The planner's notes as text: the properties at the top, the “Done” list, and saving a file so it's never left half written."""
import fcntl, json, os, re, secrets
from datetime import date, datetime, timedelta


class Bad(ValueError):
    """A request the planner won't save. The message is shown to the person."""


# ---------- the properties at the top ----------
# Hand edits and other apps can leave Windows line ends, or a hidden mark at the very start. Both are read, and both are still there after a change.
TOP = re.compile(r"(\ufeff?---[ \t]*\r?\n)(.*?\n)??(---[ \t]*(?:\r?\n|$))", re.S)

def opened(data, odd="surrogateescape"):
    """A note's text and how its lines end. `odd` says what happens to bytes that aren't text. Normally they're kept."""
    text = data.decode("utf-8", odd)
    return (text.replace("\r\n", "\n"), "\r\n") if "\r\n" in text and text.count("\r\n") == text.count("\n") else (text, "\n")

def closed(text, end="\n"): return (text if end == "\n" else text.replace("\n", end)).encode("utf-8", "surrogateescape")

def split(text):
    m = TOP.match(text)
    return (m[2] or "", text[m.end():]) if m else (None, text)

def joined(text, head, body):
    """The note again with these properties and this text. The lines around the properties stay as they were."""
    m = TOP.match(text)
    return m[1] + head + m[3] + ("\n" if body and not m[3].endswith("\n") else "") + body

def unquote(v):
    v = v.strip()
    q = re.match(r"""("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')(?:\s+#.*)?$""", v)
    if not q: return v
    if q[1][0] == "'": return q[1][1:-1].replace("''", "'")
    try: return json.loads(q[1], strict=False)
    except ValueError: return q[1][1:-1]

def properties(head):
    """Each property with all its lines. Indented lines and list lines belong to the property above them."""
    out = []
    for line in re.findall(r"[^\n]*\n|[^\n]+", head):
        m = re.match(r"""(["']?)([\w-]+)\1[ \t]*:""", line)
        if m: out.append((m[2], [line]))
        elif out and re.match(r"[ \t]+\S|-(\s|$)|\s*$", line): out[-1][1].append(line)
        else: out.append((None, [line]))
    return out

def value(lines):
    """What a property says, also when it runs on over several lines or is a list of one thing."""
    first, rest = lines[0].split(":", 1)[1].strip(), [l.strip() for l in lines[1:] if l.strip()]
    if rest and re.match(r"-(\s|$)", rest[0]): return unquote(rest[0][1:]) if len(rest) == 1 and not first else ""
    if rest: first = " ".join(rest if re.fullmatch(r"[|>][-+\d]*", first) else [first, *rest]).strip()
    return unquote(first)

def fields(head): return {name: value(lines) for name, lines in properties(head) if name}  # one that's there twice counts as its last line says

def scalar(key, value):
    if value in (None, ""): return ""
    s = str(value)
    if key in ("title", "next", "time", "ended", "project", "chat", "part_of"): return " " + json.dumps(s, ensure_ascii=False)
    return " " + s

def with_fields(text, changes):
    """Changes only the named property lines. Everything else in the note stays exactly as it was. None takes the line out."""
    head, body = split(text)
    if head is None: raise Bad("This note has no properties at the top, so it can't be changed here.")
    parts, end = properties(head), "\r\n" if TOP.match(text)[1].endswith("\r\n") else "\n"
    for key, v in changes.items():
        new = f"{key}:{scalar(key, v)}{end}"
        at = [i for i, p in enumerate(parts) if p[0] == key]
        if not at: parts += [(key, [new])] if v is not None else []; continue
        for i in reversed(at[:-1]): del parts[i]  # it was there more than once, and only the last one counted
        at = at[-1] - len(at) + 1; more = parts[at][1][1:]
        if sum(bool(re.match(r"\s*-(\s|$)", l)) for l in more) > 1: raise Bad(f"“{key}” holds a list in this note. Change it in Obsidian.")
        blank = len(more)
        while blank and not more[blank - 1].strip(): blank -= 1
        parts[at] = (key, [new] * (v is not None) + more[blank:])
    return joined(text, "".join(l for _, lines in parts for l in lines), body)

def label(project):
    m = re.fullmatch(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]", project or "")
    return (m[2] or m[1]) if m else (project or "")

def real_date(v):
    """A date the way the planner writes it, also from “2027-1-5” or one with a time after it. Empty when there's no such day."""
    m = re.fullmatch(r"(20\d\d)-(\d\d?)-(\d\d?)(?:[T ]\d\d?:\d\d.*)?", str(v))
    try: return date(*map(int, m.groups())).isoformat() if m else ""
    except ValueError: return ""

def real_time(v):
    """A time of day as 14:30, also from “9:30”, “14:30:00” or “2:30 PM”. Empty when there's no such time."""
    m = re.fullmatch(r"(\d\d?):(\d\d)(?::\d\d)?(?:\s*([AaPp])\.?[Mm]\.?)?", str(v))
    if not m or m[3] and not 1 <= int(m[1]) <= 12: return ""
    hour = int(m[1]) % 12 + 12 * (m[3] in "Pp") if m[3] else int(m[1])
    return f"{hour:02}:{int(m[2]):02}" if hour < 24 and int(m[2]) < 60 else ""


# ---------- finished rounds ----------
# Each time a repeating plan was finished is a line in its own note, newest first, because the plan itself moves on to its next day.
SESSION = re.compile(r"^- (\d{4}-\d\d-\d\d), (\d{1,2}:\d\d [AP]M) to (\d{1,2}:\d\d [AP]M)[ \t]*(?=\r?$)", re.M)
CLOCK = re.compile(r"([01]\d|2[0-3]):[0-5]\d")

def said(t): return datetime.strptime(t, "%H:%M").strftime("%I:%M %p").lstrip("0")

def session(done, ended, took):
    """A finished round as a line. It ends when he said so, and starts as long before that as it took."""
    end = datetime.strptime(ended, "%H:%M"); start = max(end - timedelta(minutes=took), end.replace(hour=0, minute=0))
    return f"- {done}, {said(start.strftime('%H:%M'))} to {said(ended)}"

def sessions(body):
    out = []
    for m in SESSION.finditer(body):
        try: a, z, _ = *(datetime.strptime(x, "%I:%M %p") for x in m.group(2, 3)), date.fromisoformat(m[1])
        except ValueError: continue
        out.append({"done": m[1], "ended": z.strftime("%H:%M"), "took": max(1, int((z - a).total_seconds() // 60))})
    return out[:60]

def with_session(body, line):
    """Adds the line on top of the note's “Done” list, starting the list when there isn't one."""
    if body and not body.endswith("\n"): body += "\n"
    m = re.search(r"^## Done[ \t]*(?:\r?\n)+", body, re.M)
    if m: return body[:m.end()] + line + "\n" + body[m.end():]
    return (body.rstrip() + "\n" if body.strip() else "") + f"\n## Done\n\n{line}\n"


# ---------- files ----------
def write(path, data, like=None):
    """Puts the whole file in place at once. After a crash or an empty battery it's the old version or the new one, never half of it."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".planner-{secrets.token_hex(4)}.tmp")
    try:
        with open(tmp, "wb") as f:
            f.write(data); f.flush()
            if like: os.fchmod(f.fileno(), like.st_mode & 0o7777)
            try: fcntl.fcntl(f.fileno(), 85)  # F_BARRIERFSYNC: the contents reach the disk before the new name does
            except OSError: os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        try: os.unlink(tmp)
        except OSError: pass
        raise

def there(path):
    """Whether a file has exactly this name. A Mac also finds “gym.md” when it's asked for “Gym.md”."""
    folder, name = os.path.split(os.fspath(path))
    try: f = os.open(path, os.O_RDONLY | 0x200000)  # O_SYMLINK: a link counts as itself
    except FileNotFoundError: return False
    except OSError: f = None
    if f is not None:
        try:
            if os.path.basename(fcntl.fcntl(f, fcntl.F_GETPATH, b"\0" * 1024).split(b"\0")[0]) == os.fsencode(name): return True
        except OSError: pass
        finally: os.close(f)
    try: return name in os.listdir(folder)
    except OSError: return False

def sweep(folder):
    """Removes the planner's own half-written files from a save that was cut off a while ago."""
    try: found = list(os.scandir(folder))
    except OSError: return
    for f in found:
        try:
            if re.fullmatch(r"\.planner-[0-9a-f]{8}\.tmp|\..{1,80}\.[0-9a-f]{6}\.tmp", f.name) and datetime.now().timestamp() - f.stat().st_mtime > 60: os.unlink(f.path)
        except OSError: continue
