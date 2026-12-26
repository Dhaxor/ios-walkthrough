#!/bin/bash
# Everything detailed goes to out/run.log, which is encrypted; the public log only says how far it got.
set -uo pipefail
mkdir -p out work/files work/app
exec 3>&1 >out/run.log 2>&1
say() { echo "== $(date -u +%T) $*"; echo "$(date -u +%T) $*" >&3; }
export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 HOMEBREW_NO_ENV_HINTS=1

say "getting everything ready"
# An older Mac starts with an older Xcode; the newest one it has brings the newest iPhones.
case "$(sw_vers -productVersion)" in 15.*) sudo xcode-select -s "$(ls -d /Applications/Xcode_26*.app | sort -V | tail -1)";; esac
echo "macOS $(sw_vers -productVersion), $(xcodebuild -version | tr '\n' ' ')"
( curl -fsSL --retry 3 -o work/app.tar.gz "$APP_URL" && tar -xzf work/app.tar.gz -C work/app && echo "app ready" ) & P_APP=$!
( npm install -g appium@4.1.0 --no-audit --no-fund && appium driver install --source=npm appium-xcuitest-driver@13.13.1 \
  && appium driver run xcuitest download-wda -- --kind=sim --platform=iOS --outdir="$PWD/work/wda" --fallback-queue-max-len=5; ls work/wda ) > out/setup-appium.log 2>&1 & P_APPIUM=$!
npm install --no-audit --no-fund > out/setup-npm.log 2>&1 & P_NPM=$!
python3 sounds.py work/files & P_SOUNDS=$!

# Spotlight reads the whole new disk while the tests run.
sudo mdutil -a -i off > /dev/null 2>&1 || true
# What keeps this Mac busy, once a minute.
( while sleep 45; do date -u +%T; top -l 2 -s 3 -n 14 -o cpu -stats pid,command,cpu,th | tail -15; uptime; done > out/busy.log 2>&1 ) &
# A loopback sound device: what this Mac plays is what the simulator's microphone hears.
brew install --cask blackhole-2ch > out/setup-sound.log 2>&1; brew install switchaudio-osx sox >> out/setup-sound.log 2>&1
sudo killall coreaudiod || true; sleep 4
SwitchAudioSource -a
SwitchAudioSource -t output -s "BlackHole 2ch"; SwitchAudioSource -t input -s "BlackHole 2ch"
osascript -e "set volume output volume 100" -e "set volume input volume 100"
echo "output: $(SwitchAudioSource -c -t output), input: $(SwitchAudioSource -c -t input)"
say "sound device: $(SwitchAudioSource -c -t input 2>/dev/null | grep -q BlackHole && echo ready || echo missing)"

RUNTIME=$(xcrun simctl list runtimes available -j | python3 -c "import json,sys; r=[x for x in json.load(sys.stdin)['runtimes'] if x.get('platform')=='iOS']; r.sort(key=lambda x:[int(p) for p in x['version'].split('.')]); print(r[-1]['identifier'])")
TYPE=$(xcrun simctl list devicetypes -j | python3 -c "import json,sys; print(next(d['identifier'] for d in json.load(sys.stdin)['devicetypes'] if d['name']==sys.argv[1]))" "$PHONE")
export UDID=$(xcrun simctl create "walk" "$TYPE" "$RUNTIME")
echo "$PHONE $TYPE $RUNTIME $UDID"
[ -n "$UDID" ] || { say "no simulator"; exit 1; }
defaults write com.apple.iphonesimulator ConnectHardwareKeyboard -bool false || true
xcrun simctl boot "$UDID"; xcrun simctl bootstatus "$UDID" -b | tail -2
say "simulator is up"

wait $P_APP || { say "the app did not download"; exit 1; }
wait $P_NPM; wait $P_SOUNDS; wait $P_APPIUM; tail -5 out/setup-appium.log
APP=$(find work/app -maxdepth 3 -name "*.app" -type d | head -1)
plist() { /usr/libexec/PlistBuddy -c "Print :$1" "$APP/Info.plist"; }
export BUNDLE_ID=$(plist CFBundleIdentifier) EXE=$(plist CFBundleExecutable)
xcrun simctl status_bar "$UDID" override --time "9:41" --dataNetwork wifi --wifiMode active --wifiBars 3 --batteryState charged --batteryLevel 100 || true
xcrun simctl install "$UDID" "$APP" || { say "the app did not install"; exit 1; }

# The songs that come with the app are also the test songs: put them where the Files picker looks.
for f in "$APP"/assets/assets/samples/*.m4a $(find "$APP" -name "*.m4a" | tr '\n' ' '); do [ -f "$f" ] && cp "$f" work/files/; done 2>/dev/null
find "$APP" -name "*.m4a" -exec cp {} work/files/ \;
mv work/files/*blue*hour*.m4a "work/files/03 - The Neighbours - Blue Hour.m4a"; mv work/files/*porch*light*.m4a "work/files/Porch Light.m4a"; mv work/files/*tin*roof*.m4a "work/files/Tin Roof.m4a"
ls -la work/files
xcrun simctl launch "$UDID" com.apple.DocumentsApp; sleep 12
DATA="$HOME/Library/Developer/CoreSimulator/Devices/$UDID/data/Containers/Shared/AppGroup"
HERE=""
for d in "$DATA"/*/; do
  id=$(/usr/libexec/PlistBuddy -c "Print :MCMMetadataIdentifier" "$d/.com.apple.mobile_container_manager.metadata.plist" 2>/dev/null)
  [ "$id" = "group.com.apple.FileProvider.LocalStorage" ] && HERE="$d/File Provider Storage"
done
echo "files go to: $HERE"; export FILES_DIR="$HERE"
if [ -n "$HERE" ]; then mkdir -p "$HERE"; for f in "03 - The Neighbours - Blue Hour.m4a" "Porch Light.m4a" "Tin Roof.m4a" "Too Short.wav" "Silence.wav" "Very Long.wav" "Broken.m4a"; do cp "work/files/$f" "$HERE/"; done; ls -la "$HERE"; fi
sleep 3; xcrun simctl terminate "$UDID" com.apple.DocumentsApp || true

export WDA_APP=$(find "$PWD/work/wda" -name "WebDriverAgentRunner-Runner.app" -type d | head -1)
echo "WDA $WDA_APP"
appium --port 4723 --log-timestamp --log-no-colors > out/appium.log 2>&1 &
for i in $(seq 1 40); do curl -sf http://127.0.0.1:4723/status > /dev/null && break; sleep 1; done
touch work/start; START=$(date +"%Y-%m-%d %H:%M:%S")
say "walking through"
node walkthrough.mjs > out/walk.log 2>&1; STATUS=$?
say "walkthrough ended ($STATUS)"; grep -E "^(PASS|FAIL|NOTE|TOTAL)" out/walk.log | cut -d' ' -f1 | sort | uniq -c >&3
xcrun simctl spawn "$UDID" log show --style compact --info --start "$START" --predicate "process == \"$EXE\" AND (messageType == error OR messageType == fault OR subsystem CONTAINS 'react' OR category CONTAINS 'javascript')" 2>/dev/null | head -c 6000000 > out/device.log
xcrun simctl spawn "$UDID" log show --style compact --info --start "$START" --predicate "(process CONTAINS 'DocumentManager' OR process CONTAINS 'FileProvider' OR process == 'fileproviderd') AND messageType >= 16" 2>/dev/null | head -c 3000000 > out/files.log
# Why the app closed, each time it did.
xcrun simctl spawn "$UDID" log show --style compact --info --start "$START" --predicate "(process == 'runningboardd' OR process == 'SpringBoard' OR process == 'ReportCrash' OR process == 'launchd_sim') AND eventMessage CONTAINS '$BUNDLE_ID' AND (eventMessage CONTAINS[c] 'exit' OR eventMessage CONTAINS[c] 'terminat' OR eventMessage CONTAINS[c] 'crash')" 2>/dev/null | head -c 1000000 > out/exits.log
find ~/Library/Logs/DiagnosticReports -newer work/start -name "*$EXE*" -exec cp {} out/ \; 2>/dev/null
tail -c 3000000 out/appium.log > work/a && mv work/a out/appium.log
say "crash reports: $(ls out/*.ips 2>/dev/null | wc -l | tr -d ' ')"
exit $STATUS
