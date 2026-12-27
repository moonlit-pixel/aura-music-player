# Aura Music Player 1.9.0: features

A local music player for Obsidian, in the sidebar and inside notes. It needs Obsidian 1.7.2 or newer, needs no account. It uses the network only when you play a YouTube link, or search LRCLIB for lyrics after turning that on.

## New in 1.9.0

- **Now Playing tab:** large artwork, blurred background, synced lyrics, star rating, visualizer (bars, waveform, circle), keyboard control (space and arrows).
- **Sound:** crossfade (0–12 s), five-band equalizer with presets, limiter, bypass, ReplayGain. All off by default.
- **Lyrics:** `.lrc` and `.txt` files with the song’s name (or in a `lyrics` folder), attach, detach, edit, time-stamp, offset, click a line to seek. Optional LRCLIB search.
- **Library:** genres, recently added, more tags, edit details inside Aura (files are not changed), tags, ratings, multi-select, extra folders, scan progress and cancel.
- **Search:** `genre:jazz year:1990..1999 duration:<180 artist:name tag:calm source:vault`, with recent searches.
- **Playlists:** smart playlists (all or any rules), duplicate, save queue.
- **Bookmarks:** moments and albums, add to a note, export and import.
- **Insights:** listening time, top tracks, artists and albums, optional streak, private session, export and reset.
- **Focus:** Pomodoro with music for work and breaks, history, optional daily-note log.
- **Notes:** `track:` and `layout: compact` embed options, playlists per folder, log template and heading.

## Audio formats

MP3, M4A, AAC, WAV, OGG, Opus, FLAC and WebM. Playback depends on what your device supports.

## Storage, sorting and extras

- Scan internal storage and connected drives for music (desktop only), with a message for any drive that is not accessible
- Add songs from your device on phone, tablet or desktop (copies them into your audio folder, or “Aura Music”)
- Sort the library by date added, title, artist or album
- Import and export M3U playlists
- Favorite button and sleep timer countdown on the player
- Seek from the lock screen, where supported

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
- The large Play button in a playlist embed starts that playlist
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
- Large lists show 100 rows at a time, with “Show more”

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
- Export the library to a JSON file in your vault, and import it (asks before replacing)

## Interface

- Sidebar player, ribbon icon and status bar
- Follows your Obsidian theme
- Embeds work in pop-out windows

## Not included

True gapless playback and offline streaming.

## Scanning storage outside your vault

Choose **Scan storage** and confirm. On Windows, Aura scans every drive letter. On macOS and Linux it scans your home folder and mounted drives. System and hidden folders are skipped, and it stops at 20,000 songs. Aura only reads these files. Phones and tablets do not allow this, and Aura says so.

## Playback through links

- Play a YouTube video, or a YouTube or YouTube Music playlist, from a pasted link
- Uses YouTube’s own embedded player
- Aura’s play/pause, next, previous, stop, volume and sleep timer control it
- Desktop workaround for YouTube error 153
- Needs internet. Private playlists, Watch later and Liked videos do not work
