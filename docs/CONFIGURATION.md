# Configuration

Open **Settings → Community plugins → Aura Music Player**.

- **Default volume:** volume used for a newly initialized player.
- **Default playback speed:** playback rate applied when Aura starts a new track.
- **Autoplay on plugin load:** asks the browser to play the remembered track. This may be blocked.
- **Remember position:** stores the current track and playback position.
- **Default repeat mode:** Off, One, or All.
- **Audio folder:** optional folder used by the vault scanner.
- **Show status bar:** show a compact playback status at the bottom of Obsidian.

Use a vault-relative path for music, such as `System/Music/song.mp3`. Avoid absolute operating-system paths.

## YouTube links

There is nothing to configure. Paste a video or playlist link into the box in the sidebar or a note player, then press **Play link**.

## Note embedding

For the fastest embed, write `![[Aura: Music-player]]` on its own line. Aura intercepts that exact reserved embed target and renders its player. No note with that name is required. For custom title, playlist selection, or compact mode, use the `aura-player` code block described in the README.
