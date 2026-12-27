# 1.9.0 against the Next-Generation Master Specification

"Built" means coded and compiled. Only logic with a Node test is verified; **nothing has been run inside Obsidian or on a device yet.**

| Spec area | Status | What is missing |
|---|---|---|
| 2.1 Playback | Partial | True gapless; explicit state machine; crossfade on iOS |
| 2.1 Effects | Built | Needs listening tests; fading song bypasses the equalizer |
| 2.2 Now Playing, visualizer | Built | Per-control visibility covers only speed, sleep, link player |
| 2.3 Lyrics | Built | Embedded lyrics; provider plug-in interface (LRCLIB only) |
| 2.4 Library | Partial | Source pause and last-scan status; move detection outside Obsidian; true list virtualization |
| 2.5 Playlists, smart playlists | Built | Nested rule groups |
| 2.6 Ratings, bookmarks, tags | Built | |
| 2.7 Insights | Built | Custom date ranges (presets only) |
| 2.8 Focus | Built | |
| 2.9 Notes and journal | Built | Full playlist layout inside an embed |
| 2.10 Atmosphere | Partial | Per-workspace memory |
| 2.11 Search | Partial | Grouped artist, album and playlist results; arrow-key navigation |
| 2.12 Settings | Built | Reset for the original 1.8 options |
| 3 Platforms, accessibility | Not tested | Windows, macOS, Linux, Android, iOS, screen readers |
| 4 Architecture | Partial | New code is modular; `main.ts` was not rewritten |
| 5 Privacy | Built | Dependency audit not run |
| 6 Testing | Partial | Unit and smoke tests; no in-app integration or manual matrix |
| 7 Release | Not done | Your smoke tests and sign-off |
| 10 Experimental ideas | Not built | External services, plugin API, sync, recommendations, themes |

## Test in Obsidian before releasing

1. Upgrade a copy of a real vault: playlists, favorites and settings are intact.
2. Turn on the equalizer while a song plays: sound continues and changes.
3. Crossfade: skip, pause and seek during a fade; never two songs left playing.
4. On a phone: background playback with effects off, then on.
5. Add a `.lrc` file and check highlighting, scrolling and line clicks.
