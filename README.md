# Aura Music Player

## Your notes are bored. So are you.

![Aura playing a YouTube link in Obsidian](demo.gif)

<p>
  <img src="note-player.jpg" alt="Aura player inside a note" width="49%">
  <img src="sidebar.jpg" alt="Aura player in the sidebar" width="49%">
</p>

You open Obsidian to think. Then you leave it to change a song, and the thought is gone.

**Aura puts your music where your ideas already are.** Play your own songs or a YouTube link from the sidebar or right inside a note, without switching apps.

- 🎧 **One player that follows you** from note to note
- 🎤 **Synced lyrics** that move with your songs
- 🎛️ **Equalizer, visualizer and crossfade** to make it sound and look like yours
- ⏱️ **Focus sessions and a sleep timer** for deep work and late nights
- ✨ **A frosted glass look** that makes your vault feel new

**Free and open source. No Aura account. No tracking.**

**Go on, keep typing in silence. Your crickets sound lovely.**

Or install Aura, press play, and pretend you were always this productive.

> *Warning: may cause head-nodding during serious note-taking. We refuse to apologise.*

A persistent music player for Obsidian. Play the audio files in your vault from a sidebar or from inside any note, with one shared player and a frosted glass look.

Made by [moonlit-pixel](https://github.com/moonlit-pixel).

## Audio formats

MP3, M4A, AAC, WAV, OGG, Opus, FLAC and WebM. Playback depends on what your device supports.

## Storage, sorting and extras

- Scan internal storage and connected drives for music (desktop only), with a message for any drive that is not accessible
- Add songs from your device on phone, tablet or desktop (copies them into your audio folder, or “Aura Music”)
- Sort the library by date added, title, artist or album
- Import and export M3U playlists
- Favorite button and sleep timer countdown on the player
- Seek from the lock screen, where supported

## Play from a link

Paste a YouTube video or playlist link at the top of the sidebar player. A playlist plays in order. While a link is open, Aura’s play/pause, next, previous, stop, seek, volume, mute, speed, shuffle, repeat and sleep timer control it. This needs internet, and some videos cannot be embedded. Private playlists, Watch later and Liked videos do not work. On desktop, Aura loads the player in a web view that identifies Obsidian to YouTube, which helps avoid error 153.

By playing a YouTube link you agree to be bound by the [YouTube Terms of Service](https://www.youtube.com/t/terms). See the [Google Privacy Policy](https://policies.google.com/privacy).

## Playback

- Play, pause, stop, next, previous and seek
- Previous restarts the song after 3 seconds, and otherwise follows what you played
- Volume, plus playback speed from 0.5× to 2×
- Shuffle without repeats
- Repeat off, one or all
- Sleep timer: 5, 10, 15, 25, 30, 45, 50, 60 or 90 minutes, with fade-out
- Focus session: pick a playlist and 25, 50 or 90 minutes
- Resume for long tracks (10 minutes by default, adjustable)
- Media keys and lock screen controls, where supported

## Playlists

- Starts with “All Music” and “Focus”
- Create, rename and delete playlists
- Add, remove and reorder songs (arrows or drag)
- Play a whole playlist
- Favorites list
- Recently played list

## Queue

- Play next or add to end
- Move up, move down, remove or clear
- Queued songs also play when repeat one is on

## Library

- Scan the whole vault or one audio folder
- New audio files are added automatically
- Renamed and deleted files are updated
- Search by title, artist or file path
- Artist, album and folder views
- Title, artist and album tags from MP3, M4A, FLAC, OGG and Opus
- Track length read during the scan
- Cover art: embedded JPEG, PNG, GIF or WebP, or a `cover`, `folder` or `front` image
- Right-click an audio file: play, play next or queue
- Play counts and library totals

## Notes

- Embed the player with `![[Aura: Music-player]]`
- Embed with options:

````
```aura-player
title: Study music
playlist: Focus
compact: true
```
````

- Give a note a playlist with the `aura-playlist` property
- Start it automatically with `aura-autoplay: true`
- Play a note’s audio links as a playlist
- Copy a timestamp link that opens a track at that moment
- Optional listening log in a daily note (skipped songs are left out)

## Commands

You can assign hotkeys to these.

- Open Aura player
- Play / pause
- Stop playback
- Next track
- Previous track
- Scan vault for audio
- Toggle shuffle
- Cycle repeat mode
- Volume up
- Volume down
- Mute / unmute
- Copy timestamp link
- Start focus session
- Play this note’s audio links

## Settings

- Default volume and playback speed
- Default repeat mode
- Autoplay when the plugin loads
- Remember playback position
- Show status bar
- Audio folder
- Sleep timer
- Resume tracks longer than (minutes)
- Listening log and log folder
- Scan now
- Export and import library data (JSON)

## Interface

- Sidebar player, ribbon icon and status bar
- Follows your Obsidian theme

## New in 1.9.0

- **Now Playing tab:** large artwork, blurred background, synced lyrics, star rating, visualizer (bars, waveform, circle), keyboard control (space and arrows).
- **Sound:** crossfade (0–12 s), ten-band equalizer with presets, limiter, bypass, ReplayGain. All off by default.
- **Lyrics:** `.lrc` and `.txt` files with the song’s name (or in a `lyrics` folder), attach, detach, edit, time-stamp, offset, click a line to seek. Optional LRCLIB search.
- **Library:** genres, recently added, more tags, edit details inside Aura (files are not changed), tags, ratings, multi-select, extra folders, scan progress and cancel.
- **Search:** `genre:jazz year:1990..1999 duration:<180 artist:name tag:calm source:vault`, with recent searches.
- **Playlists:** smart playlists (all or any rules), duplicate, save queue.
- **Bookmarks:** moments and albums, add to a note, export and import.
- **Insights:** listening time, top tracks, artists and albums, optional streak, private session, export and reset.
- **Focus:** Pomodoro with music for work and breaks, history, optional daily-note log.
- **Notes:** `track:` and `layout: compact` embed options, playlists per folder, log template and heading.

## Privacy

Online lyrics search is off by default. When on, pressing Search sends the song’s title, artist and album to lrclib.net. Nothing else is sent, and there is no telemetry.

## Not included

True gapless playback and offline streaming.

## Next and Previous

Next plays the queue first, then follows the list you started from. Previous restarts a song after 3 seconds, otherwise it goes back through what you played.

## Scanning storage outside your vault

Choose **Scan storage** and confirm. On Windows, Aura scans every drive letter. On macOS and Linux it scans your home folder and mounted drives. System and hidden folders are skipped, and it stops at 20,000 songs. Aura only reads these files and sends nothing over the network. Phones and tablets do not allow this, and Aura says so.

## Installation

> **Major update:** version 10.0.0 is a major release. Read the [changelog](CHANGELOG.md) before upgrading.

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/moonlit-pixel/aura-music-player/releases).
2. Put them in `<your vault>/.obsidian/plugins/aura-music-player/`.
3. Restart Obsidian and enable **Aura Music Player** under **Settings → Community plugins**.

## Getting started

1. Add audio files to your vault.
2. Click the Aura ribbon icon.
3. Select **Scan vault for audio**, then press play on a track.

## Embed the player in a note

The one-line form:

```markdown
![[Aura: Music-player]]
```

You don't need a note with that name.

The code block form, where every line is optional:

````markdown
```aura-player
title: My study soundtrack
playlist: Focus
compact: true
```
````

`compact` hides the volume, speed, shuffle, repeat and sleep controls.

## Privacy

Aura itself needs no account and does no tracking. It contacts YouTube only when you play a link, using its embedded player, which has its own privacy policy. To find music, the plugin lists the files in your vault and keeps those with audio extensions. Your audio stays in your vault, and playlists and settings are saved in Obsidian's plugin data.

## Development

```bash
npm install
npm run build
```

Use `npm run dev` to rebuild as you edit.

## Help

See [Troubleshooting](docs/TROUBLESHOOTING.md) or [open an issue](https://github.com/moonlit-pixel/aura-music-player/issues). To contribute, read [Contributing](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). For security problems, see [Security](SECURITY.md).

## License

[MIT](LICENSE) © 2026 moonlit-pixel

## File access

Aura lists files to find audio. Set an audio folder to limit scanning and search to that folder; if it is blank, Aura lists the whole vault.
