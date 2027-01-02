#!/bin/zsh
# Sets up Planner on this Mac and opens it. Run it again any time: it never changes or deletes a note.
#
#   ./setup.sh                        notes go in "Planner Notes" in your home folder
#   ./setup.sh --notes ~/MyVault      keep them in a folder you already have, such as an Obsidian vault
#   ./setup.sh --canvas canvas.yourschool.edu
#   ./setup.sh --login                start by itself when you log in
#   ./setup.sh --no-app               skip the Mac app (no calendar, Canvas or Gradescope)
#   ./setup.sh --no-open              don't start it or open the browser
#   ./setup.sh --check                only say what this Mac has
#   ./setup.sh --remove               stop it and take out the app and the login item. Notes and settings stay.
set -e
here=${0:A:h}; data="$HOME/Library/Application Support/Planner"; agent="$HOME/Library/LaunchAgents/local.planner.server.plist"
log="$HOME/Library/Logs/Planner.log"; url=http://127.0.0.1:8015
notes=; canvas=; login=; app=1; open=1; only=
while (( $# )); do case $1 in
  --notes) notes=${2:?--notes needs a folder}; shift;;
  --canvas) canvas=${2:?--canvas needs an address}; shift;;
  --login) login=1;; --no-app) app=;; --no-open) open=;; --check) only=check;; --remove) only=remove;;
  -h|--help) sed -n '2,12p' $0 | sed 's/^# \{0,1\}//'; exit;;
  *) echo "Unknown option: $1. Try ./setup.sh --help"; exit 2;;
esac; shift; done
ok() { echo "  ✓ $1"; }; no() { echo "  – $1"; }
up() { curl -s -m 2 $url/api/ping | grep -q '"planner"'; }

[[ $(uname) == Darwin ]] || { echo "Planner runs on a Mac."; exit 1; }

if [[ $only == remove ]]; then
  launchctl bootout gui/$UID $agent 2>/dev/null || true
  rm -f $agent; pkill -f "$here/server.py" || true
  [[ -d ~/Applications/Planner.app ]] && { pkill -f "$HOME/Applications/Planner.app/Contents/MacOS/Planner" || true; rm -rf ~/Applications/Planner.app; }
  echo "Planner is stopped and its app is gone. Your notes are still where they were, and the settings are in $data."; exit
fi

echo "Checking this Mac"
if xcode-select -p >/dev/null 2>&1 && /usr/bin/python3 -c 'import sys; sys.exit(sys.version_info < (3, 9))' 2>/dev/null; then ok "Python 3"
else echo "  ✗ Apple's Command Line Tools are missing. Run this, press Install, and start setup.sh again when it's done:"; echo "      xcode-select --install"; exit 1; fi
sdk=$(xcrun --show-sdk-version 2>/dev/null || echo 0); mac=$(sw_vers -productVersion)
(( ${mac%%.*} >= 26 && ${sdk%%.*} >= 26 )) && { can=1; ok "macOS $mac can build the Mac app"; } || { can=; no "The Mac app needs macOS 26 and its Command Line Tools. Planner runs without it, but can't see your calendar or school sites."; }
if [[ -f $here/dist/index.html ]]; then ok "The page is ready"; elif command -v npm >/dev/null; then no "The page will be built with Node"; else echo "  ✗ The page isn't built. Download the newest release, or install Node from https://nodejs.org and start setup.sh again."; exit 1; fi
if up; then no "A planner is already running at $url"; elif curl -s -m 2 $url >/dev/null; then echo "  ✗ Something else is using port 8015. Quit it and start setup.sh again."; exit 1; fi
[[ $only == check ]] && exit

[[ -f $here/dist/index.html ]] || (cd $here/web && npm ci && npm run build)

echo "Setting it up"
mkdir -p $data ${log:h}; chmod 700 $data
NOTES=$notes CANVAS=$canvas /usr/bin/python3 - "$here" "$data" <<'P'
import json, os, sys
from pathlib import Path
here, data = sys.argv[1], Path(sys.argv[2]); sys.argv = ["setup.sh"]; sys.path.insert(0, here); sys.dont_write_bytecode = True
import server
asked = os.environ["NOTES"]
if asked:
    folder = Path(asked).expanduser().resolve(); new = not (folder / "Open Work").is_dir()
    if new: server.new_notes(folder)
    server.write(data / "setup.json", json.dumps({"notes": str(folder)}, indent=1).encode())
folder = server.notes_folder(None, data)
print(f"  ✓ Your notes are in {folder}")
if os.environ["CANVAS"]:
    host = server.canvas_host(os.environ["CANVAS"]); f = data / "settings.json"
    s = json.loads(f.read_text()) if f.exists() else {}
    server.write(f, json.dumps({**s, "canvas": host}, indent=1).encode()); print(f"  ✓ Canvas is {host}")
P

if [[ -n $app && -n $can ]]; then
  echo "  … Building the Mac app (up to a minute)"
  if $here/app/build.sh > $data/build.log 2>&1; then ok "Planner.app is in your Applications folder (~/Applications)"
  else no "The Mac app didn't build, so the calendar and school sites stay off. The reason is in $data/build.log"; fi
fi

if [[ -n $login ]]; then
  mkdir -p ${agent:h}; rm -f $agent
  /usr/libexec/PlistBuddy -c "Add :Label string local.planner.server" -c "Add :ProgramArguments array" -c "Add :ProgramArguments:0 string /usr/bin/python3" \
    -c "Add :ProgramArguments:1 string $here/server.py" -c "Add :ProgramArguments:2 string --watch-calendar" -c "Add :RunAtLoad bool true" \
    -c "Add :StandardOutPath string $log" -c "Add :StandardErrorPath string $log" $agent >/dev/null
  ok "It starts by itself when you log in"
fi
[[ -z $open ]] && exit
# One that's already running from this folder starts again, so it has the newest version and settings.
launchctl bootout gui/$UID $agent 2>/dev/null || true
if pkill -f "$here/server.py"; then sleep 1; fi
[[ -f $agent ]] && { launchctl bootstrap gui/$UID $agent; for _ in {1..40}; do up && break; sleep .25; done; }
$here/Start\ Planner.command
echo; echo "Open it any time at $url, or with Start Planner in this folder."
