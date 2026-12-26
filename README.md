# Aura Music Player

A persistent music player for Obsidian. Play the audio files in your vault from a sidebar or from inside any note, with one shared player and a frosted glass look.

Made by [moonlit-pixel](https://github.com/moonlit-pixel).

> This is an early release. Try it on a copy of your vault first.

## Features

### Playback
- Play, pause, stop, previous, next and seek.
- Previous restarts the track if more than 3 seconds have played.
- Volume and playback speed from 0.5× to 2×.
- Repeat off, repeat one or repeat all.
- Shuffle across your whole library.
- One audio engine shared by the sidebar and every note embed.
- Remembers your last track and position. Autoplay on load is optional.

### Library
- Scan the whole vault, or add from one audio folder.
- Search every audio file in the vault by name or path, even before scanning.
- Mark favorites.
- Favorites and playlists follow renamed files.
- Supports MP3, M4A, AAC, WAV, OGG, OPUS, FLAC and WEBM. Playback depends on your system's codecs.

### Playlists and queue
- Create, rename and delete playlists, and add tracks to them.
- **All Music** holds your library.
- Playing a playlist starts its first track. Next and previous then follow the library order.
- Add tracks to **Up next**, which plays before anything else, or clear it.

### Extras
- Sleep timer: 5, 10, 15, 30, 45, 60 or 90 minutes. It turns off when Obsidian restarts.
- Counts of tracks, plays and favorites.
- Ribbon button and clickable status bar.
- Export and import your library data as JSON.
- Glass styling that follows your light or dark theme.

## Installation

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

## Commands

Open the command palette and search for **Aura**: open player, play or pause, stop, next, previous, scan vault, toggle shuffle and cycle repeat mode.

## Settings

Default volume, playback speed, repeat mode, autoplay, remember position, status bar, audio folder, sleep timer, scan, export and import. See [Configuration](docs/CONFIGURATION.md).

## Privacy

No account, no network requests and no tracking. To find music, the plugin lists the files in your vault and keeps those with audio extensions. Your audio stays in your vault, and playlists and settings are saved in Obsidian's plugin data.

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
