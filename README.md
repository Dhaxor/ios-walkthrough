# iPhone simulator walkthrough

Test scripts that tap through an iPhone app on a GitHub Mac. No app code lives
here. The build to test comes from the `APP_URL` secret, and the screenshots and
logs leave the machine encrypted with the `RESULTS_KEY` secret.

- `run.sh` sets up a simulator, a loopback sound device and Appium.
- `walkthrough.mjs` taps through the app and writes `results.json`.
- `sounds.py` makes the test sounds, and `voice.mjs` plays them on the loopback and
  records how loud each second really was.
- `standin.mjs` stands in for YouTube's player. YouTube asks GitHub's machines to
  sign in ("confirm you're not a bot", error 150), so its real player never plays here.
- Nothing the simulator plays reaches the loopback, so the Mac plays the stand-in's
  song itself the moment the video starts. The `loopback` step measures where each
  sound goes; it is only worth running after a change to the sound setup.
- Each run is one half of the tour on one phone (`gh workflow run walkthrough.yml
  -f size=small -f half=b`), so four can go side by side. `-f steps=standin` runs
  only the steps named.
- GitHub drops a job that no Mac picks up within 15 minutes. `-f mac=macos-15` asks
  the other kind of Mac.
