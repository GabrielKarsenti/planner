#!/bin/zsh
# Builds Planner.app. Usage: app/build.sh [folder to put it in, default ~/Applications]
set -e
here=${0:A:h}; out=${1:-$HOME/Applications}/Planner.app; tmp=$(mktemp -d)
mkdir -p $tmp/Planner.app/Contents/{MacOS,Resources}
xcrun swiftc -O $here/main.swift -o $tmp/Planner.app/Contents/MacOS/Planner
cp $here/Info.plist $tmp/Planner.app/Contents/; [[ -f $here/Planner.icns ]] && cp $here/Planner.icns $tmp/Planner.app/Contents/Resources/
codesign -f -s "Apple Development" --identifier local.planner $tmp/Planner.app
rm -rf $out; mv $tmp/Planner.app $out; echo "Built $out"
