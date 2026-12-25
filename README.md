# Signal K Voice Commands

0.3.3 • onboard preview for Node.js 22 or newer. No runtime dependencies.

The plugin interprets PUT requests on `voice.command`. It reads live Signal K values, discovers CZone circuit and mode status, and can speak answers or advance a Music Assistant queue. No subscription replay, cloud service, LLM or microphone required. CZone switching is disabled until individual circuits are enabled.

## Install alongside Node-RED

Use the directory for the active Signal K configuration. Back it up first. For the first trial, keep the existing Boaty flow enabled. During a maintenance window, run the following as the Signal K service account. Replace the example configuration directory as needed.

```sh
cd ~/.signalk
npm install --save --ignore-scripts --no-audit --no-fund https://github.com/mattsmitchell/signalk-voice-commands/archive/refs/heads/main.tar.gz
sudo systemctl restart signalk
```

Sign in as an administrator and open **Apps & Plugins → Configuration** (older servers use **Server → Plugin Config**). Choose **All Plugins**, search for `voice`, then enable **Voice Commands** and save. New plugins may appear under **Unconfigured**, separate from **Disabled**. Direct link on your server: `/admin/#/serverConfiguration/plugins/signalk-voice-commands`. The Store catalog can omit a locally installed preview. If the console already loads, skip reinstallation. Use `/plugins/signalk-voice-commands/overview` to check the live `active` flag. Leave all optional features off. In the same logged-in admin browser open `/plugins/signalk-voice-commands/ui/index.html`. Try a phrase without sending audio or executing commands. Refresh for recent activity, delivery results, aliases and currently discovered CZone states. Edit aliases in plugin configuration, for example “how fast” → “speed over ground”. Use one exact phrase per mapping. Multiple different matches are rejected.

### First authenticated request

With a read/write Signal K token already in TOKEN, test from the server. Replace port 3000 if necessary.

```sh
curl -sS -X PUT http://127.0.0.1:3000/signalk/v1/api/vessels/self/voice/command \\
  -H "Authorization: Bearer ${TOKEN:?set TOKEN first}" \\
  -H 'Content-Type: application/json' \\
  -d '{"value":"probe"}'
```

Probe is silent. Check the History tab. Replace probe with a question. Structured clients should use the following shape, generating a new UUID and current ISO time per utterance.

```json
{"value":{"id":"example-id","deviceId":"salon","text":"battery status"}}
```

For stronger replay protection include `issuedAt` in the object. Supplied timestamps must be no more than 15 seconds old or 5 seconds ahead. Reuse the exact envelope on transport retry. Recent IDs are shared across inputs. A conflicting reuse is rejected. Bare strings have no retry protection. No guaranteed exactly-once delivery.

## What to ask

- Battery status, battery voltage, are we charging, solar production
- How fast are we going, course over ground, heading, depth
- Wind speed, apparent wind speed, water temperature
- Is the anchor light on, are the galley lights off, is sailing active

House bank 0, positive current for charging, true heading/course, depth below transducer. Solar sums one recent panelPower or power reading per controller and reports the count. When no standard solar readings are fresh, the plugin uses CZone monitoring power for Solar_Port, Solar_Stbd, Solar_Arch_Port and Solar_Arch_Stbd. Check the reported count for partial totals. Electrical measurements expire after 120 seconds, navigation and environment after 15. Circuit and mode answers use the stored boolean regardless of age because CZone suppresses unchanged switches. This cannot detect a lost connection. Exact names take priority over shortened light names. For status questions an alias can also map a name such as “galley light” to “Galley Stove Light”. CZone names come from electrical.czone and electrical.czone.modes slugs with boolean switch.state values.

## Optional features

- **Speech** checks local Boat Assistant on port 8770 and calls /say once. A completed information request returns the answer separately from audio delivery. Check history for playback status. Busy announcements are not queued.
- **Music** enables “skip this song” and “next track” for any permitted writer. Requires the local Boat Assistant idle check, Music Assistant on 8095, MA_TOKEN in the Signal K service environment and a queue ID in plugin configuration. Keep credentials out of source and aliases. The PUT returns pending followed by an asynchronous result. An accepted API request does not verify audible playback. No automatic retry. Audio and music dispatch share a busy guard and 2.5-second minimum interval.
- **Boaty 0.1.1 compatibility** also accepts commands.voiceAssistant.command. Disable the old Node-RED PUT handler and deploy before enabling this option. Test the APK probe. Use a single handler per path. To roll back disable the plugin before enabling Node-RED again.

Any client permitted to write the path can trigger enabled commands without arming. Do not enable optional actions on an untrusted server. Device IDs are caller claims, never authenticated by this handler. The last 256 recorded requests and their answers are stored in voice-history.json in plugin data and available to admin routes. Pending work is marked uncertain after restart and never replayed. Preview phrases travel in a query string and may appear in HTTP logs. Do not use secrets.

## Music and CZone controls

Music supports skip, previous track, pause and resume. Enable voice volume separately for volume up, volume down and requests like “set volume to twenty five percent”. Set the Music Assistant player ID if it differs from the queue ID.

Open Voice permissions from the plugin settings or the Permissions link on the console and use the prefilled checkboxes to allow on/off and optional dimming per circuit. Filter the list by name and save the permissions. Use a named circuit in dimming requests, such as “turn the salon lights on to fifty percent”. Voice writes use the CZone plugin's own handlers and permissions, including its read/write and confirmation settings. Use exact circuit names or an explicitly configured alias. A complete uppercase word in a discovered CZone name can also be spoken letter by letter: “turn on S S B operation”, “turn off V H F” and “turn on A I S” resolve to the corresponding exact circuit slugs, if present. Capitalized ordinary words are not split, missing or ambiguous matches still fail closed, and explicit circuit permissions are unchanged. The downloaded speech vocabulary includes these generated acronym phrases for discovered circuits. Spoken answers sent to the speech service spell complete uppercase words letter by letter (e.g. VHF is on → V H F is on). Displayed answers, history, action identifiers and permissions retain their original text. Switches require a recent timestamp and transaction ID on voice.command. Enable each permitted mode separately in the Modes list. “Activate marina mode” requests a CZone mode change. Inputs remain read-only. A completed action indicates the downstream request was accepted. Verify the actual switch state separately.

## Development

Run `npm test` for simulated Signal K and playback tests. Run `npm pack` to create a local installation archive. This preview is not published to npm.

The permissions editor at `/plugins/signalk-voice-commands/ui/permissions.html` combines the CZone catalogue with known CZone switch states. Refresh available actions to rescan without losing unsaved changes. Bulk operations affect visible rows in one category. Dimming requires individual selection. Missing devices retain their settings. Music and volume master switches still apply. Instrument permissions apply to the supported questions, including aliases. Future circuit providers need their own stable identity and verified write route.

Preview checks a phrase. Execute sends a live authenticated request using your browser session. History refreshes every five seconds while visible.

For repeat updates with a trusted GitHub source archive, install the included helper once with `install -m 755 update-voice /usr/local/bin/update-voice` from the plugin directory and run `update-voice /tmp/filename.tar.gz` as root. This installation layout assumes Signal K runs as root under systemd.

### Teaching question aliases

Open History after a 422 response and select Create alias. Choose a read-only question and save. Suggestions are advisory and never trigger an action. Saving reloads this plugin. The original rejection remains in history.

Try “how are we doing on power”, “which lights are still on” or “heading and water depth”. Join up to three supported question names with “and”. Light status uses the last reported states of CZone circuits whose names contain light or lights. House battery current indicates net charging or discharge. Total consumption requires a recent aggregate watt reading, and daily solar energy requires a recent daily kWh counter that resets on the boat's day boundary. Configure these optional vessel-relative paths in plugin settings.
