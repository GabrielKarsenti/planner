"""A color for every class, project and calendar. Each keeps its first color until the owner picks another."""
import json, re, threading

# Far apart from each other, the first ones most of all.
PALETTE = """#5ac3fe #d9553f #0aa052 #916cdf #d7b43b #fd8fba #0394ba #4cd39f #c9559f #ae7c02 #c68e88 #d09efc #83ab85 #8a9ecb #fe9a6e #0b8be3 #119c84 #d75072 #b25ec5 #b29c6c #67abb4 #b690b6 #647beb #699704 #c86a0a #aeadfd #85cd75 #b3c24f #eb94df #11d2c7 #f2a548 #12cde9 #ff9595 #948900 #8eb8fe #0a999f""".split()
HEX = re.compile(r"#[0-9a-f]{6}")
EVENT = re.compile(r"event:\S.{0,398}")  # one event with a color of its own; every day of a repeating one shares it

def lab(c):
    """OKLab, where the same distance looks like the same difference."""
    r, g, b = ((v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4) for v in (int(c[i:i + 2], 16) / 255 for i in (1, 3, 5)))
    l, m, s = (.4122214708 * r + .5363325363 * g + .0514459929 * b) ** (1 / 3), (.2119034982 * r + .6806995451 * g + .1073969566 * b) ** (1 / 3), (.0883024619 * r + .2817188376 * g + .6299787005 * b) ** (1 / 3)
    return .2104542553 * l + .7936177850 * m - .0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + .4505937099 * s, .0259040371 * l + .7827717662 * m - .8086757660 * s

def alike(a, b): return sum((x - y) ** 2 for x, y in zip(lab(a), lab(b))) < .07 ** 2

class Colors:
    def __init__(self, path, write):
        self.path, self.write, self.lock = path, write, threading.Lock()
        try: d = json.loads(path.read_text())
        except (OSError, ValueError): d = {}
        clean = lambda m: {str(k): v for k, v in m.items() if isinstance(v, str) and HEX.fullmatch(v)} if isinstance(m, dict) else {}
        d = d if isinstance(d, dict) else {}
        self.first, self.own, self.events = clean(d.get("first")), clean(d.get("own")), clean(d.get("events"))

    def _save(self): self.write(self.path, json.dumps({"first": self.first, "own": self.own, "events": self.events}, indent=1, ensure_ascii=False).encode())

    def of(self, names, given={}):
        """Colors for these names. A new name gets the first color no other has, or `given` for a calendar that already has its own."""
        with self.lock:
            new = [n for n in dict.fromkeys(names) if n not in self.first]
            taken = [c.lower() for c in given.values() if HEX.fullmatch(str(c).lower())] if new else []
            near = {p for p in PALETTE if any(alike(p, c) for c in taken)}  # too close to a calendar's color, so kept for last
            for n in new:
                mine = str(given.get(n, "")).lower()
                used = [*self.first.values(), *self.own.values()]
                self.first[n] = mine if HEX.fullmatch(mine) else min(PALETTE, key=lambda p: (used.count(p), p in near))
            if new: self._save()
            return {n: {"color": self.own.get(n, self.first[n]), "own": n in self.own} for n in dict.fromkeys(names)} | {n: {"color": c, "own": True} for n, c in self.events.items()}

    def pick(self, picks):
        """{name: "#rrggbb"}, or "" to go back to the first color. Returns what was wrong, or ""."""
        if not isinstance(picks, dict): return "That isn't a color."
        for n, c in picks.items():
            if not (n in self.first or isinstance(n, str) and EVENT.fullmatch(n)) or not isinstance(c, str) or (c and not HEX.fullmatch(c.lower())): return "That isn't a color."
        with self.lock:
            for n, c in picks.items():
                if n not in self.first:
                    if c: self.events[n] = c.lower()
                    else: self.events.pop(n, None)
                elif c and c.lower() != self.first[n]: self.own[n] = c.lower()
                else: self.own.pop(n, None)
            self._save()
        return ""
