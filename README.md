# The Woodshed

A music player for the audio files in your Obsidian vault. Pick a folder, and The Woodshed shows everything in it as a library in the sidebar: each subfolder is a playlist, and tracks play one after another.

Made for practice recordings and jam sessions, but it plays any music you keep in your vault.

## Features

- A library in the sidebar, with subfolders that fold open and track counts.
- A now-playing card with a scrubber, previous / play / next buttons, and the current track's folder.
- Plays straight through a folder and loops back to the start.
- Works with your keyboard's media keys and the system's now-playing controls.
- Updates by itself when you add, move or rename files.
- Follows your theme's colours, light or dark, and turns off its motion when "reduce motion" is on.
- Supports mp3, m4a, wav, ogg and flac.

Nothing leaves your vault: there are no accounts, no streaming services and no network calls.

## Use

1. Put your audio in a folder in your vault, for example `Jams`. Subfolders are fine.
2. In **Settings → The Woodshed**, set **Jams folder** to that folder.
3. Open the player with the ribbon icon or the command palette (*Open The Woodshed*).

## Install by hand

Copy `main.js`, `manifest.json` and `styles.css` from the latest release into `<your vault>/.obsidian/plugins/woodshed/`, then turn on The Woodshed in **Settings → Community plugins**.

## Build

```
npm install
npm run build
```

## License

MIT
