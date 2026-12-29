"""Turns what the owner said about his week into plans, with a model that runs on this Mac (Qwen, the copy Swoop already keeps).

voice.py starts this with Swoop's own Python and no network. One line of JSON comes in for each question and one goes out.
"""
import json, sys

out, sys.stdout = sys.stdout, sys.stderr  # the model's own messages must not end up between the answers
import mlx.core as mx
from mlx_vlm import load, stream_generate
from mlx_vlm.prompt_utils import apply_chat_template
from mlx_vlm.structured import build_json_schema_logits_processor

model, processor = load(sys.argv[1], trust_remote_code=False)
tokenizer = getattr(processor, "tokenizer", processor)
mx.set_cache_limit(256 * 1024**2)

RULES = """You turn what a college student says out loud about his week into plans for his planner.
First write "changed": every time he corrects himself or drops something, what counts in the end, such as "gym is at 6, not 5". Write "none" if he never does.
Then write "plans", one for each thing he wants to do, in the order he said them. Follow "changed". Never add a plan he didn't say. Leave out small talk, things he already finished and things he dropped.
- "said": the words of his that the plan comes from, copied.
- "title": short and plain, starting with a verb, without the day or time. Fix words the microphone misheard when a name in the list makes it clear.
- "place": the class, project or area it belongs to. Use the named class or project when there is one.
- "day": the day he wants to do it, as he said it. Empty if he named none for this plan, even when the plan before it had one.
- "time": the start time in 24 hours like 15:30, only if he said an hour. "In the morning" is not an hour. A workout or dinner "at 6" is 18:00. Otherwise empty.
- "part": morning, afternoon or evening if he said so, otherwise any.
- "minutes": how long he said, or a sensible guess.
- "due": the day it has to be finished, only for a deadline. "by Friday" and "due Friday" are deadlines, so then "day" stays empty unless he also named a day to do it.
- "repeat": only if he said it happens again and again."""


def text(limit=None): return {"type": "string", **({"maxLength": limit} if limit else {})}
def one(values): return {"type": "string", "enum": values}


def answer(ask):
    days = [""] + ask["days"]
    fields = {"said": text(200), "title": text(90), "place": one(ask["places"]),
              "day": one(days), "time": {"type": "string", "pattern": "^(([01][0-9]|2[0-3]):[0-5][05])?$"}, "part": one(["any", "morning", "afternoon", "evening"]),
              "minutes": {"type": "integer", "minimum": 5, "maximum": 480}, "due": one(days), "repeat": one(["", "Daily", "Weekdays", "Weekly", "Monthly"])}
    form = {"type": "object", "additionalProperties": False, "required": ["changed", "plans"], "properties": {"changed": text(400), "plans": {"type": "array", "maxItems": 25, "items": {
        "type": "object", "properties": fields, "required": list(fields), "additionalProperties": False}}}}
    about = "\n".join(["Places: " + "; ".join(ask["places"]), "", "Tasks he already has, to get the names right:", *("- " + t for t in ask["tasks"]), "", "What he said:", ask["text"]])
    prompt = apply_chat_template(processor, model.config, [{"role": "system", "content": RULES}, {"role": "user", "content": about}], num_images=0, enable_thinking=False)
    said = "".join(p.text for p in stream_generate(model, processor, prompt, max_tokens=3500, temperature=0.0, logits_processors=[build_json_schema_logits_processor(tokenizer, form)]))
    return json.loads(said[said.index("{"):])


print(json.dumps({"ready": True}), file=out, flush=True)
for line in sys.stdin:
    ask = json.loads(line)
    try: reply = answer(ask)
    except Exception as e: reply = {"error": f"{type(e).__name__}: {e}"}
    print(json.dumps({"key": ask.get("key"), **reply}), file=out, flush=True)
