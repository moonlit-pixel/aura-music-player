# Troubleshooting

### The player says it cannot play a file
Check that the path is correct and that the file format is supported by your operating system and Obsidian's embedded browser.

### After upgrading to 10.0.0
This is a major update. Read the [changelog](../CHANGELOG.md) first. If a file will not play on iPhone or iPad, check your iOS version: versions older than iOS 18.7 may not play some Ogg or Opus files.

### YouTube shows error 153
Update Obsidian and Aura, then close the link player and play the link again. If it still fails, report it with your Obsidian version and operating system.

### A YouTube playlist does not play
Use a public or unlisted playlist. Private playlists, Watch later and Liked videos do not work. A mix needs a link that includes a video. Some videos cannot be embedded.

### Aura's buttons do not control the video
Wait for the video to load and try again. You can always use YouTube's own controls.

### Autoplay does not start
This is usually a browser autoplay restriction. Press Play once. Aura cannot bypass operating-system or browser restrictions.

### Music stops when Obsidian closes
The plugin can preserve a track and position, but it cannot keep audio playing after the app or operating system terminates it.

### The plugin does not appear
Confirm that `.obsidian/plugins/aura-music-player/` contains `manifest.json`, `main.js`, and `styles.css`. Then reload Obsidian and enable Aura in Community plugins.

### Build errors
Use a current Node.js LTS release, run `npm install`, then `npm run build`. Please include the full error text when reporting a problem.
