"""Planning by talking. The page records, Speaky's speech model writes it down and Swoop's language model sorts it into plans.

Both run on this Mac in helpers that can't use the network. The sound is only ever in memory. The helpers start with the first press of
the button and are let go after a few quiet minutes, since they take several GB.
"""
import json, secrets, subprocess, threading, time
from pathlib import Path
from queue import Empty, Queue

HERE, HOME = Path(__file__).resolve().parent, Path.home()
QUIET = 240  # seconds without use before the models are let go
CUT_OFF = "(version 1)(allow default)(deny network*)"


class Helper:
    """A program that answers one line of JSON with another."""
    def __init__(self, command, log): self.command, self.log, self.child, self.lines, self.lock = command, log, None, None, threading.Lock()

    def start(self):
        if self.child and self.child.poll() is None: return False
        with open(self.log, "w") as log:
            self.child = subprocess.Popen(["/usr/bin/sandbox-exec", "-p", CUT_OFF, *self.command], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=log, text=True, bufsize=1)
        self.lines = Queue()
        def read(out, q):
            for l in out: q.put(l)
            q.put("")  # it stopped
        threading.Thread(target=read, args=(self.child.stdout, self.lines), daemon=True).start()
        return True

    def get(self, wait):
        line = self.lines.get(timeout=wait)
        if not line: raise OSError("the helper stopped")
        return json.loads(line)

    def ask(self, question, wait):
        self.child.stdin.write(json.dumps(question) + "\n"); self.child.stdin.flush()
        return self.get(wait)

    def stop(self):
        child, self.child = self.child, None
        if child:
            child.kill()
            threading.Thread(target=child.wait, daemon=True).start()


class Voice:
    def __init__(self, data, bad, ears=None, brain=None):
        speaky, swoop = HOME / "Library/Application Support/Speaky/models", HOME / "Library/Application Support/Swoop"
        self.ears = Helper(ears or [str(HOME / "Applications/Speaky.app/Contents/MacOS/SpeakyEars"), str(speaky)], data / "voice-ears.log")
        self.brain = Helper(brain or [str(swoop / "runtime/bin/python3"), "-I", str(HERE / "brain.py"), str(swoop / "models/qwen")], data / "voice-brain.log")
        self.need = [] if ears else [Path(self.ears.command[0]), speaky, Path(self.brain.command[0]), swoop / "models/qwen"]
        self.bad, self.talk, self.done, self.now, self.used, self.busy = bad, None, [], "", time.time(), 0
        threading.Thread(target=self.rest, daemon=True).start()

    def ready(self): return all(p.exists() for p in self.need)

    def rest(self):
        while True:
            time.sleep(20)
            if not self.busy and time.time() - self.used > QUIET:
                with self.ears.lock: self.ears.stop()
                with self.brain.lock: self.brain.stop()

    def do(self, b):
        self.used = time.time(); self.busy += 1
        try: return {"begin": self.begin, "sound": self.sound, "finish": self.finish, "cancel": self.cancel, "plan": self.plan}[b.get("do")](b)
        except KeyError: raise self.bad("That isn't something the voice button can do.")
        finally: self.busy -= 1; self.used = time.time()

    def hear(self, question, wait=20):
        try: r = self.ears.ask(question, wait)
        except (OSError, ValueError, Empty, AttributeError):
            self.ears.stop(); self.talk = None
            raise self.bad("The speech model stopped. Press the voice button to try again.")
        if r.get("error"): raise self.bad("The speech model couldn't hear that. Try again.")
        return r

    def ready_brain(self):
        with self.brain.lock:
            if self.brain.start(): self.brain.get(120)

    def begin(self, b):
        if not self.ready(): raise self.bad("Talking to the planner uses the models of Speaky and Swoop, and one of them isn't on this Mac.")
        def warm():  # it loads while he talks
            try: self.ready_brain()
            except (OSError, ValueError, Empty): self.brain.stop()
        threading.Thread(target=warm, daemon=True).start()
        with self.ears.lock:
            self.ears.start()
            names = [str(n)[:60] for n in b.get("names", [])][:150]
            self.hear({"op": "cancel"}, 90)
            self.hear({"op": "begin", "names": names}, 90)
            self.talk, self.done, self.now = secrets.token_hex(6), [], ""
            return {"talk": self.talk}

    def mine(self, b):
        if not self.talk or b.get("talk") != self.talk: raise self.bad("That recording has ended. Press the voice button to start again.")

    def sound(self, b):
        with self.ears.lock:
            self.mine(b)
            r = self.hear({"op": "chunk", "samples": b.get("samples"), "raw": b.get("samples"), "rate": b.get("rate")})
            if r.get("text"): self.now = r["text"]
            if r.get("ended"):
                self.done.append(self.hear({"op": "next"}).get("text") or self.now); self.now = ""
            return {"text": " ".join([*self.done, self.now]).strip()}

    def finish(self, b):
        with self.ears.lock:
            self.mine(b)
            heard = " ".join([*self.done, self.hear({"op": "finish"}).get("text") or self.now]).strip()
            self.talk = None
            # The careful model reads everything once more. Its words count unless it lost a good part of them.
            try: again = (self.ears.ask({"op": "reread"}, 40).get("text") or "").strip()
            except (OSError, ValueError, Empty, AttributeError): self.ears.stop(); again = ""
            return {"text": again if len(again.split()) >= .7 * len(heard.split()) else heard}

    def cancel(self, b):
        with self.ears.lock:
            if self.talk and b.get("talk") == self.talk:
                self.hear({"op": "cancel"}); self.talk = None
        return {}

    def plan(self, b):
        text = str(b.get("text", "")).strip()[:6000]
        if not text: raise self.bad("I didn't hear any words.")
        try:
            self.ready_brain()
            with self.brain.lock: r = self.brain.ask({"text": text, **{k: list(dict.fromkeys(str(x)[:160] for x in b[k]))[:120] for k in ("days", "places", "tasks")}}, 120)
        except (OSError, ValueError, Empty, AttributeError):
            self.brain.stop(); raise self.bad("The planning model on this Mac didn't answer. Your words are kept, so you can try again.")
        if "plans" not in r: raise self.bad("The planning model couldn't sort that. Your words are kept, so you can try again.")
        return {"plans": r["plans"], "changed": r.get("changed", "")}
