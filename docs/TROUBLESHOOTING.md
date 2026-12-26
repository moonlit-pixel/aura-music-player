# Troubleshooting

### The player says it cannot play a file
Check that the path is correct and that the file format is supported by your operating system and Obsidian's embedded browser.

### Autoplay does not start
This is usually a browser autoplay restriction. Press Play once. Aura cannot bypass operating-system or browser restrictions.

### Music stops when Obsidian closes
The plugin can preserve a track and position, but it cannot keep audio playing after the app or operating system terminates it.

### The plugin does not appear
Confirm that `.obsidian/plugins/aura-music-player/` contains `manifest.json`, `main.js`, and `styles.css`. Then reload Obsidian and enable Aura in Community plugins.

### Build errors
Use a current Node.js LTS release, run `npm install`, then `npm run build`. Please include the full error text when reporting a problem.
