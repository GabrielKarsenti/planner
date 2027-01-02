import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { build } from 'vite'
import { expect, test } from 'vitest'
import { comesRound, following } from './repeat'

// The Mac's rules are in server.py, the website's and the iPhone's are in here. They have to agree, or a task ends up on another day.
const PY = `
import json, random, sys
sys.argv = ["server.py"]
import server
from datetime import date, timedelta
r, out = random.Random(7), []
for n in range(6000):
    day = date(2026, 1, 1) + timedelta(r.randrange(1500)); repeat = r.choice([x for x in server.REPEATS if x])
    if r.random() < .2: day = r.choice([date(2027, 1, 31), date(2027, 2, 28), date(2028, 2, 29), date(2027, 3, 14), date(2027, 11, 7), date(2027, 12, 31)])
    month = r.choice([None, None, 29, 30, 31]) if repeat == "Monthly" and day.day >= 28 else None
    done = day + timedelta(r.choice([-9, -2, -1, 0, 0, 0, 1, 1, 2, 8, 40])); ended = f"{r.randrange(24):02}:{r.randrange(60):02}"; today = max(done, done + timedelta(r.choice([0, 0, 0, 1, 5])))
    out.append([day.isoformat(), repeat, month, done.isoformat(), ended, today.isoformat(), server.following(day, repeat, month, f"{done} {ended}", today).isoformat()])
print(json.dumps(out))`

test('a repeating task comes back on the same day on the Mac, the website and the iPhone', () => {
  const all = JSON.parse(execFileSync('/usr/bin/python3', ['-c', PY], { cwd: new URL('../../..', import.meta.url).pathname.replaceAll('%20', ' '), encoding: 'utf8', maxBuffer: 1e8 }))
  expect(all.length).toBe(6000)
  const wrong = all.filter(([day, repeat, monthDay, done, ended, today, next]) => following({ day, repeat, monthDay }, done, ended, today) !== next)
  expect(wrong.slice(0, 3)).toEqual([])
  // and the calendar already shows it there before this round is finished
  const unseen = all.filter(([day, repeat, monthDay, done, ended, , next]) => done === day && ended > '04:00' && !comesRound({ day, repeat, monthDay }, next))
  expect(unseen.slice(0, 3)).toEqual([])
})

test.each(['rules', 'words'])('the %s in the iPhone app are built from this code', async part => {
  process.env.PART = part
  const made = await build({ configFile: new URL('../../vite.phone.config.ts', import.meta.url).pathname.replaceAll('%20', ' '), logLevel: 'silent', build: { write: false } })
  const code = (Array.isArray(made) ? made : [made]).flatMap(x => x.output).map(x => x.code ?? '').join('')
  expect(code.length).toBeGreaterThan(10000)
  expect(code === readFileSync(new URL(`../../../iPhone/App/${part}.js`, import.meta.url), 'utf8'), 'Run `npm run phone` and build the iPhone app again.').toBe(true)
}, 60000)
