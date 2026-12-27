# Changelog

## 10.0.1

- Fixed: code and style issues reported by the Obsidian review.

## 10.0.0 (major update)

- Major update: this is a major version release. Review these notes before upgrading.
- Changes since 1.8.0, the last release:
- Added: Now Playing tab, synced lyrics, visualizer, crossfade, equalizer, ReplayGain, smart playlists, ratings, tags, bookmarks, Insights, Pomodoro, multi-select, genres, more search filters and settings.
- Changed: your data is backed up once to `data-backup-before-1.9.json` in the plugin folder before the upgrade.
- Changed: M3U export asks before writing paths from outside the vault.
- Changed: tags are read again on the next scan.
- Known limits: no true gapless playback; no crossfade on iOS; lyrics files beside songs outside the vault are not found automatically.
- Fixed: "repeat one" now repeats the current video inside a YouTube playlist.
- Fixed: the player and status bar could say paused while a YouTube video was playing.
- Changed: with a YouTube link open, seek, progress, play state, mute, speed, shuffle, repeat and media keys now control and follow the YouTube player.
- Changed: the Ogg/Opus notice on iPhone and iPad now says iOS versions older than 18.7 may not play some Ogg or Opus files.

## 1.8.0

- Added: play YouTube and YouTube Music playlist links.
- Added: play/pause, next, previous, stop, volume and sleep timer work with YouTube links.
- Fixed: added a desktop workaround for YouTube error 153. The desktop player now identifies the app to YouTube.

## 1.7.1

- YouTube links only, removed SoundCloud feature due to violation of their policies and added Youtube terms and services link. Removed the desktop workaround.
  
## 1.7.0
- Fixed player not opening in sidebar
- 
## 1.6.0

- Added: play a YouTube or SoundCloud link from the sidebar or a note player, using their embedded players.
- Fixed: the sidebar panel could open blank.

## 1.5.2

- Fixed: playing on launch with autoplay off, one bad file, embed Pause, restored embeds, play total, long queue, lists lost on upgrade, slow bulk imports.
- Added: storage and drive scan (reads files outside the vault), sorting, M3U, favorite button, timer countdown, lock screen seek.
- Add songs from your device on phone, tablet or desktop (copies them into your audio folder, or “Aura Music”)
- Tests run on every push.

## 1.5.1

- Fixed cover art memory use, renaming the playing song, bad files, built-in list name clashes, tag reading, saving and import, embeds and narrow layout.
- Large libraries are shown 100 rows at a time and rebuilds are merged.
- Export saves a JSON file in the vault. Import asks first. Plays count after listening.
- Narrowing the audio folder keeps earlier tracks and playlists; only scanning, search and new files are limited to the folder.

## 1.5.0

- Fixed FLAC/Ogg/Opus tags, search titles, note autoplay, sleep dropdown, renames, empty focus sessions.
- Resume defaults to 10 minutes, skipped songs are not logged, play/pause no longer redraws the library.
- With an audio folder set, only that folder is listed.

- Lengths read during scan; JPEG, PNG, GIF and WebP art; resume for any length.
- Album tags, album art, artist/album/folder views, automatic library additions, media keys, volume commands.
- Note soundtracks (`aura-playlist`, `aura-autoplay` properties), notes as playlists, timestamp links, focus sessions, long-track resume, listening log.


Also includes the 0.2 work:

- Playback stays inside the chosen playlist; playlist, Favorites and Recently played views; editable queue; file menu actions.
- Shuffle no longer repeats; Previous follows what was played; queued songs work with repeat one.
- Search by tagged artist; embed controls stay current; safer import.

## 0.1.4
- Releases are now built by GitHub Actions from a committed lockfile, with artifact attestations.

## 0.1.3
- Fixed the review findings. Requires Obsidian 1.7.2 or later.
- Settings now appear in Obsidian's settings search.

## 0.1.2 — Fixes and glass look
- Fixed the build, playlist dialogs, scan folder data loss, saved speed, sleep timer and time display.
- Added playlist rename and delete, and clear queue.
- Favorites and playlists now follow renamed files.
- Wikilink embed now targets Live Preview as well as Reading view.
- Glass styling.

## 0.1.1 — Vault-wide music search
- Added a type-to-search box to the embedded and sidebar players.
- Searches audio files throughout the vault, including files not yet scanned into Aura.
- Select a result to add it to the library and start playback.

## 0.1.0 — Initial public-development build
- Shared persistent audio engine
- Sidebar player and note-embedded player
- Playlists, queue, shuffle, repeat modes
- Volume, mute, seek, speed, sleep timer
- Vault audio scan, favorites, listening statistics
- Commands, status bar, settings, and data persistence
