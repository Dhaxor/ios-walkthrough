# iPhone simulator walkthrough

Test scripts that tap through an iPhone app on a GitHub Mac. No app code lives
here. The build to test comes from the `APP_URL` secret, and the screenshots and
logs leave the machine encrypted with the `RESULTS_KEY` secret.

- `run.sh` sets up a simulator, a loopback sound device and Appium.
- `walkthrough.mjs` taps through the app and writes `results.json`.
- `sounds.py` makes the test sounds.
