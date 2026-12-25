# Sugar Shack voice testing

Install the server update first. Restart Signal K outside a passage or active automation. Hard-refresh the admin page. Existing grants remain in place.

## Pair and reload

In Voice Commands, expand **Wake phrases and vocabulary**. Use one spoken spelling per line. Include all alternatives you want to keep, for example hey boson and hey boatswain. One to thirty entries are accepted. Unknown model words may be skipped by Vosk. Save, then reload on the tablet. The tablet keeps a single locally saved vocabulary including the wake list. Compare the logged revision to GET /plugins/signalk-voice-commands/vocabulary. Changes in wake words alone update the revision.

Automatic checks run while listening, every five minutes by default. After a download fails, retry is scheduled in one minute. The previous recognizer stays active until a quiet interval of ten seconds after a command or detected speech. A persistent noisy room can delay activation. Stop and Listen starts with the latest saved copy. Use built-in disables automatic refresh. Live changes to the check interval apply at the next scheduling cycle.

## Tests without equipment commands

Keep live commands off. The guided section saves local WAV and JSON on each Record 6s tap. Start speaking when the counter starts. Previous lets you repeat a recording. Export the ZIP before clearing samples or uninstalling. The reference script uses Hey Bosun even if custom wake names are in use. The app stores up to 100 samples. Treat recordings as private.

## Playback and forecasts

Enable music transport and play requests only if replacing the configured Music Assistant queue is desired. Confirm the configured queue ID and play permission. The separate Spotify option allows external search, including local misses. Music Assistant must already have a working Spotify provider. Test a known playlist first. Up to 300 playlists and 100 favourite artists are requested when enabled and refreshed on vocabulary checks after 24 hours. Cached entries prime recognition. Playback searches the current library. Curated styles are editable. Exact library genre lookup depends on Music Assistant support. No library tags are edited. Search playback is never retried automatically.

Boat Weather is opt-in and specific to the Sugar Shack host. It uses systemd-run under matt with the existing Boat Assistant environment file and weather.py --preview. It requires the Signal K service to be able to start the transient unit. Each request fetches a fresh briefing including any available solar outlook. With Boat Weather 0.4.0 installed, say “what is tomorrow’s weather forecast” or “what is the weather like for the next week” (seven calendar days including today). Ordinary weather questions still fetch today. The weekly outlook is for the current GPS position, not a route forecast. Previewing tomorrow or the week requires the corresponding weather.py flag; the bridge refuses unsupported versions rather than silently returning today’s forecast. The morning service and lock are untouched. Verify without playback with the command below.

```sh
systemd-run --quiet --wait --pipe --collect --uid=matt \
  --property=RuntimeMaxSec=95s \
  --property=EnvironmentFile=/home/matt/docker/boat-assistant/secrets.env \
  /usr/bin/python3 -B /home/matt/docker/boat-weather/weather.py --preview
```

Append `--tomorrow` or `--week` to the preview command to check extended forecasts directly. The new speech phrases are included in the server vocabulary; reload the tablet vocabulary after updating the plugin. Existing weather opt-in and speech settings still apply.

Recognition failure replies require speech enabled and a wake-gated unknown in live mode. Level zero silences these replies. A 30-second cooldown limits repeat responses. A recognized but unsupported command still yields a normal rejection. Dashboard rotation and embedded browser control are outside this release.
