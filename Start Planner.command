#!/bin/zsh
# Double-click to open the planner at http://127.0.0.1:8015. It keeps running until the Mac restarts.
# To stop it sooner: pkill -f "the folder this file is in/server.py"
here=${0:A:h}; url=http://127.0.0.1:8015; log="$HOME/Library/Logs/Planner.log"; mkdir -p "${log:h}"
up() { curl -s -m 2 $url/api/ping | grep -q '"planner"'; }
if ! up; then
  nohup /usr/bin/python3 "$here/server.py" --watch-calendar >> "$log" 2>&1 &!
  for _ in {1..40}; do up && break; sleep .25; done
fi
if up; then open $url; echo "The planner is open in your browser. You can close this window."
else echo "The planner didn't start. The reason is at the end of $log:"; tail -3 "$log"; fi
