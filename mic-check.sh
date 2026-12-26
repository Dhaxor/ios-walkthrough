#!/bin/bash
# expo-audio's AudioStream.start() in an empty app: what happens when there is no microphone, with and without a check first.
EXPO=58.1.5; AUDIO=58.0.12
mkdir -p out; HERE=$PWD; say() { echo "== $(date -u +%T) $*" | tee -a out/result.txt; }
cat > check.swift <<'S'
import AVFoundation
struct Busy: Error {}
func check() throws {
  let input = AVAudioEngine().inputNode
  let format = input.outputFormat(forBus: 0)
  guard format.sampleRate > 0, format.channelCount > 0, input.inputFormat(forBus: 0).sampleRate == format.sampleRate else { throw Busy() }
}
S
for K in iphoneos iphonesimulator; do T=arm64-apple-ios16.4; [ $K = iphonesimulator ] && T=$T-simulator
  xcrun swiftc -typecheck -sdk "$(xcrun --sdk $K --show-sdk-path)" -target $T check.swift && say "the check compiles for $K"; done
npx --yes create-expo-app@latest probe --template blank@sdk-58 --no-install > out/create.log 2>&1; cd probe
node -e 'const f=require("fs"),a=JSON.parse(f.readFileSync("app.json"));a.expo.name="probe";a.expo.slug="probe";a.expo.ios={bundleIdentifier:"probe.mic"};a.expo.plugins=[["expo-audio",{microphonePermission:"test"}]];f.writeFileSync("app.json",JSON.stringify(a))'
npm i "expo@$EXPO" "expo-audio@$AUDIO" expo-asset > ../out/npm.log 2>&1; npx expo install --fix >> ../out/npm.log 2>&1; npm ls expo expo-audio react-native | tee -a ../out/npm.log
cat > App.js <<'J'
import { useEffect } from "react";
import { Text } from "react-native";
import { requestRecordingPermissionsAsync, useAudioStream } from "expo-audio";
const say = (w) => fetch("http://localhost:9911/" + encodeURIComponent(w)).catch(() => {});
let n = 0;
export default function App() {
  const { stream } = useAudioStream({ sampleRate: 44100, channels: 1, encoding: "int16", onBuffer: () => { if (++n === 3) say("hears"); } });
  useEffect(() => { (async () => {
    await say("open"); const p = await requestRecordingPermissionsAsync(); await say("permission " + p.granted);
    try { await stream.start(); say("started"); } catch (e) { say("refused: " + e.message); }
    setTimeout(() => say("alive"), 4000);
  })(); }, []);
  return <Text>probe</Text>;
}
J
F=node_modules/expo-audio/ios/AudioStream.swift; cp $F ../plain.swift
node -e '
const fs=require("fs"),f=process.argv[1],s=fs.readFileSync(f,"utf8"),a="    let hardwareFormat = inputNode.outputFormat(forBus: 0)\n";
if(s.split(a).length!==2)throw new Error("changed");
fs.writeFileSync(f,s.replace(a,a+`    let microphoneFormat = inputNode.inputFormat(forBus: 0)
    guard hardwareFormat.sampleRate > 0, hardwareFormat.channelCount > 0, microphoneFormat.sampleRate == hardwareFormat.sampleRate else {
      throw AudioStreamException("There is no microphone to listen with at the moment")
    }
`))' $F
cp $F ../checked.swift; diff ../plain.swift ../checked.swift
npx expo prebuild -p ios > ../out/prebuild.log 2>&1 || (cd ios && pod install >> ../../out/prebuild.log 2>&1)
build() { cp ../$1.swift $F; (cd ios && xcodebuild -workspace probe.xcworkspace -scheme probe -configuration Release -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath ../dd ARCHS=arm64 CODE_SIGNING_ALLOWED=NO build) > ../out/build-$1.log 2>&1; tail -2 ../out/build-$1.log
  rm -rf ../$1.app; cp -R dd/Build/Products/Release-iphonesimulator/probe.app ../$1.app && say "built $1: $(grep -c 'AudioStream.swift' ../out/build-$1.log) mentions of AudioStream.swift in the log"; }
build checked; build plain; cd "$HERE"
cat > ear.py <<'P'
import http.server, urllib.parse
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self): open("heard.txt", "a").write(urllib.parse.unquote(self.path[1:]) + "\n"); self.send_response(200); self.end_headers(); self.wfile.write(b"ok")
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", 9911), H).serve_forever()
P
python3 ear.py & 
RUNTIME=$(xcrun simctl list runtimes available -j | python3 -c "import json,sys; r=[x for x in json.load(sys.stdin)['runtimes'] if x.get('platform')=='iOS']; r.sort(key=lambda x:[int(p) for p in x['version'].split('.')]); print(r[-1]['identifier'])")
U=$(xcrun simctl create probe "iPhone 17 Pro" "$RUNTIME"); xcrun simctl boot $U; xcrun simctl bootstatus $U -b > /dev/null; sleep 20
try() { # name, app, 1 = restart the Mac's sound service right before
  xcrun simctl terminate $U probe.mic 2>/dev/null; xcrun simctl install $U $2.app; xcrun simctl privacy $U grant microphone probe.mic; : > heard.txt; B=$(ls ~/Library/Logs/DiagnosticReports/probe*.ips 2>/dev/null | wc -l)
  [ "$3" = 1 ] && sudo killall coreaudiod; xcrun simctl launch $U probe.mic > /dev/null
  for i in $(seq 40); do grep -q alive heard.txt && break; sleep 1; done; sleep 4
  A=$(ls ~/Library/Logs/DiagnosticReports/probe*.ips 2>/dev/null | wc -l); say "$1, $2: $(tr '\n' ';' < heard.txt) crash reports: $((A - B))"; }
system_profiler SPAudioDataType | tee out/devices.log
for i in 1 2; do try "no sound device" checked; try "no sound device" plain; done
brew install --cask blackhole-2ch > out/brew.log 2>&1; brew install switchaudio-osx >> out/brew.log 2>&1; sudo killall coreaudiod; sleep 5
SwitchAudioSource -t output -s "BlackHole 2ch"; SwitchAudioSource -t input -s "BlackHole 2ch"; system_profiler SPAudioDataType >> out/devices.log
xcrun simctl shutdown $U; xcrun simctl boot $U; xcrun simctl bootstatus $U -b > /dev/null; sleep 20
for i in 1 2; do try "a working microphone" checked; try "a working microphone" plain; done
for i in 1 2 3; do try "sound service just restarted" checked 1; try "sound service just restarted" plain 1; done
cp ~/Library/Logs/DiagnosticReports/probe*.ips out/ 2>/dev/null; echo; cat out/result.txt; true
