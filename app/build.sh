#!/bin/zsh
# Builds Planner.app. Usage: app/build.sh [folder to put it in, default ~/Applications]
# It's signed with your Apple Development certificate if you have one. Without one it still works, but macOS asks about the calendar again after every build.
set -e
here=${0:A:h}; out=${1:-$HOME/Applications}/Planner.app; tmp=$(mktemp -d); plist=$tmp/Planner.app/Contents/Info.plist
mkdir -p $tmp/Planner.app/Contents/{MacOS,Resources} ${out:h}
xcrun swiftc -O $here/main.swift -o $tmp/Planner.app/Contents/MacOS/Planner
cp $here/Info.plist $plist; [[ -f $here/Planner.icns ]] && cp $here/Planner.icns $tmp/Planner.app/Contents/Resources/
/usr/libexec/PlistBuddy -c "Set :PlannerFolder ${here:h}" $plist
id=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" $plist); sign=-
security find-identity -v -p codesigning | grep -q "Apple Development" && sign="Apple Development"
codesign -f -s $sign --identifier $id $tmp/Planner.app
rm -rf $out; mv $tmp/Planner.app $out; echo "Built $out"
