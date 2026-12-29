import sys, tempfile, unittest
from pathlib import Path
import voice

EARS = '''import json,sys
n=0
for l in sys.stdin:
    q=json.loads(l); r={"text":"ready"}
    if q["op"]=="chunk": n+=1; r={"text":"gym at five" if n<2 else "call mom","ended":n==1}
    if q["op"]=="next": r={"text":"Gym at five."}
    if q["op"]=="finish": r={"text":"Call mom."}
    if q["op"]=="reread": r={"text":"Gym at 5. Call mom."}
    print(json.dumps(r),flush=True)
'''
BRAIN = '''import json,sys
print("{}",flush=True)
for l in sys.stdin: print(json.dumps({"changed":"none","plans":[{"title":json.loads(l)["text"]}]}),flush=True)
'''

class Talking(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.TemporaryDirectory(); self.addCleanup(self.d.cleanup); d = Path(self.d.name)
        (d / "e.py").write_text(EARS); (d / "b.py").write_text(BRAIN)
        self.v = voice.Voice(d, ValueError, [sys.executable, str(d / "e.py")], [sys.executable, str(d / "b.py")])
        self.addCleanup(self.v.brain.stop); self.addCleanup(self.v.ears.stop)

    def test_words_then_plans(self):
        t = self.v.do({"do": "begin"})["talk"]
        self.assertEqual(self.v.do({"do": "sound", "talk": t, "samples": "", "rate": 48000})["text"], "Gym at five.")
        self.assertEqual(self.v.do({"do": "sound", "talk": t, "samples": "", "rate": 48000})["text"], "Gym at five. call mom")
        text = self.v.do({"do": "finish", "talk": t})["text"]
        self.assertEqual(text, "Gym at 5. Call mom.")
        self.assertEqual(self.v.do({"do": "plan", "text": text, "days": [], "places": [], "tasks": []})["plans"][0]["title"], text)

    def test_an_old_recording_is_refused(self):
        t = self.v.do({"do": "begin"})["talk"]; self.v.do({"do": "cancel", "talk": t})
        for do in "sound", "finish":
            with self.assertRaises(ValueError): self.v.do({"do": do, "talk": t})
        with self.assertRaises(ValueError): self.v.do({"do": "nothing"})

if __name__ == "__main__": unittest.main()
