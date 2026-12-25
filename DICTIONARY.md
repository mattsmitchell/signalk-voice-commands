# Voice dictionary · 0.8.0

In Signal K plugin settings choose Open command console, then Dictionary.
Dictionary changes save immediately. Save configuration
for reminder and learning preferences. Reload the dictionary if another editor
or a new suggestion changed it while you were working.

The dictionary combines built-in question variants and equipment status names
with the previous configuration's aliases and equipment edits. Imported settings
remain in the legacy configuration for rollback. Edit them in the dictionary from
now on. Command syntax, numeric parsing, dynamic names and device permissions
still belong to the existing handlers. Recognition-only words remain a separate
setting. Equipment names affect status questions only. Existing legacy aliases
keep their original equipment resolution behaviour.

## Add translation

Use Add translation on a rejected history item or in Dictionary. Use the full target
command you would normally give Boaty. Check it in Preview beforehand. Approving
a phrase has no effect on past transactions. Explicit confirmation is required
for new action aliases. Normal permission and freshness checks still apply.
Leave recognition unchecked for misheard phrases. For intentional new wording,
check it and let the tablet refresh, or tap Reload Vocabulary.

Local learning uses timed voice.command requests with a reported device ID.
An unknown near-match to a known question can create a pending suggestion.
A failed phrase followed within 15 seconds by a similarly worded accepted
reading on the same device can also create a suggestion. By default no audio or transcripts
go to an AI service. Pending entries never run. Rejection suppresses suggestions
until deleted. Automatic reminders require speech, with one reminder per five
minutes across devices. Edit the reminder text using {command}. The queue holds
100 pending items. Bulk approval is limited to selected standard questions.

## Storage and recovery

The plugin data directory contains dictionary.json and dictionary.backup.json.
Keep these alongside your Signal K backups. The distributed dictionary-defaults.json
is merged at startup. Reset removes a local override. Disable keeps it through
upgrades. Use counts for accepted phrase matches are flushed every 30 seconds
and on stop. Undo restores the previous manual snapshot. Export saves the merged
view. Import stages new enabled custom phrases only, skipping duplicates and
equipment. For full recovery restore the data files with Signal K stopped.

The Spotify search timeout is 30 seconds. Local searches get 15 seconds per request
and playlist playback at 45 seconds.

## Optional Groq assistance

Set GROQ_API_KEY in the Signal K service environment, restart, then open
AI assistance in plugin settings. Keep Collect suggestions enabled.
Select Suggest for review and save. Execute "how breezy is the anchorage"
in the console. Preview stays offline. See History for the score or HTTP failure.
Use a fresh phrase for each test. Saved entries, including pending or rejected
ones, suppress further remote lookups. Use Review to check and approve a proposal.

Off is the default. When enabled, eligible unmatched questions from timed
voice.command requests including web Execute can send normalized transcript
text to Groq. This may include private words spoken aloud. Text classification includes any configured terminology. No audio, sensor
values, device IDs or dictionary are attached. One lookup per ten seconds,
eight second timeout, no retry. Credentials stay on the server. Provider usage
limits and charges depend on your account.

The model picks one fixed reading or abstains. Scores are uncalibrated.
Below 80 the classifier abstains. In Answer mode the score threshold defaults
to 95. Automatic learning is a separate opt-in. It enables exact phrases for
approved reading types and adds them to the next grammar refresh if space
permits. With WAV input, only the successful Whisper wording is eligible.
A clean Whisper question that already resolves to a permitted local instrument
can enter the grammar without a second classification request. Unmatched
questions below threshold stay pending when scored at least 80. Existing
pending, rejected or disabled entries are never promoted automatically.
Review, edit or disable learned phrases in Dictionary. The uploaded vocabulary
is a grammar, not acoustic model training. The tablet can flag unsupported
words in Transaction if the native lookup is available.

## Command recordings

Boaty Marine 0.6.0 can submit one authenticated multipart POST to
/plugins/signalk-voice-commands/audio instead of the normal PUT. Requires
Signal K readwrite router support. Install the server first. Enable live
commands and Send live command WAV on the tablet. Turn off WAV uploads to
return to text-only PUT. Never retry an uncertain control request blindly.
The tablet sends the wake-gated command clip, which may include nearby voices.
Use HTTPS where possible. HTTP exposes the bearer token and recording on the LAN.

Audio defaults to local. Fallback uploads unresolved clips to Groq Whisper.
Comparison uploads every clip and waits for both recognizers. Preferred mode
chooses Whisper wording for equivalent readings. Cloud failure retains local
operation. Only a locally matched action can run. Disagreements are rejected.
These modes are independent of text handling. To stay fully offline choose
Local only and Off. Server history keeps both transcripts and timing data,
never WAV bytes. No automatic backlog upload. Keep recordings on the tablet
only with its separate sample option. Each upload is limited to 12 seconds
of 16 kHz mono signed PCM16 WAV with a standard 44-byte header. The server
accepts a command JSON field and an audio file. Device IDs are self-reported.
