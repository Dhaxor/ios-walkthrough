# iPhone simulator walkthrough

Test scripts that tap through an iPhone app on a GitHub Mac. No app code lives
here. The build to test comes from the `APP_URL` secret, and the screenshots and
logs leave the machine encrypted with the `RESULTS_KEY` secret.

- `run.sh` sets up a simulator, a loopback sound device and Appium.
- `walkthrough.mjs` taps through the app and writes `results.json`.
- `sounds.py` makes the test sounds.
- `standin.mjs` stands in for YouTube's player. YouTube asks GitHub's machines to
  sign in ("confirm you're not a bot", error 150), so its real player never plays here.
- Nothing the simulator plays reaches the loopback, so the Mac plays the stand-in's
  song itself the moment the video starts. The `loopback` step measures where each
  sound goes; it is only worth running after a change to the sound setup.
- Each phone's tour runs in two halves side by side (`steps` in the workflow). The
  repository variable `STEPS`, if set, replaces both with the steps named in it.
