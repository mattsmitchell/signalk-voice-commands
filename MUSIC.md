# Music searches in 0.8.3

Enable music transport and play requests, configure a queue, and enable Spotify searches if desired. Explicit “from Spotify” or “on Spotify” requests skip the local library. The provider must be configured in Music Assistant. A live play request replaces the current queue.

Try “play Madonna from Spotify”, “play Motown hits playlist from Spotify”, “play artist Madonna”, “play album True Blue from Spotify” or “play track Material Girl from Spotify”. Use the title alone after album or track. For duplicate exact titles the first available result wins.

When both recognizers request playback with the same provider and media type but different names, each candidate is searched. Unresolved local searches can fall back to Spotify. An exact match can win against an unmatched name. A configured genre remains a plausible alternative for a general request. Two different plausible results or no clear winner leave the queue unchanged. Repeat the full command with the wake phrase and specify artist or playlist. Preview stays local.

History shows the two catalogue matches in Vosk and Whisper order, the selected name, search duration and playback request duration. Request accepted means Music Assistant accepted the command.

Vocabulary refresh includes library playlists, favourite artists and albums, and up to 50 recent names accepted for playback by this plugin since startup. Library refresh is hourly on vocabulary requests. These are recognition hints only.

## 0.8.4 — Songs by artist

Use “play I'm on a Boat by T-Pain” or “play song I'm on a Boat by T-Pain from Spotify”. The plugin searches up to 20 tracks by title per query and checks artist credits and explicit featured credits. For competing title-and-artist requests, a unique local match takes precedence over Spotify fallback. Both valid but different results require a repeat. If the library omits the requested credit, try the artist listed in Music Assistant.

## 0.9.0 — Fusion speaker zones

Enable music transport, volume control and Fusion speaker zones in Music and playback. Fusion Control must permit writes. Use its instance ID (default helm) and the zone IDs salon, cockpit, bow and tower.

“Turn down the bow speakers” changes only bow by one native level. “Turn up the salon speakers to volume ten” sets salon to exactly 10, even if the current level is higher. Levels are 0–24 subject to the Fusion limit. Zone commands require a timed voice.command request. A failed zone request never falls back to master volume.

“Crank it up”, “crank up the jams”, “crank up the music” and “crank up the tunes” use the usual single Music Assistant volume-up step.
