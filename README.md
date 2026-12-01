# Cantus

*Cantus* is Latin for "song" or "playing".

A music player for the audio in your Obsidian vault. Pick a folder, and Cantus shows everything in it as a library in the sidebar: each subfolder is a playlist, and tracks play one after another.

Made for practice recordings and jam sessions, but it plays any music you keep in your vault.

## Features

- A library in the sidebar, with subfolders that fold open and track counts.
- A now-playing card with a scrubber, previous / play / next buttons, and the current track's folder.
- Plays straight through a folder and loops back to the start.
- Works with your keyboard's media keys and the system's now-playing controls.
- Updates by itself when you add, move or rename files.
- Follows your theme's colours, light or dark, and turns off its motion when "reduce motion" is on.
- Plays mp3, m4a, aac, wav, ogg, opus and flac, and the sound of webm, mkv, mp4, mov and 3gp videos.
- Can turn everything you add into mp3 automatically (desktop, off by default; see below).

Nothing leaves your vault: there are no accounts, no streaming services and no network calls.

## Use

1. Put your audio in a folder in your vault, for example `Music`. Subfolders are fine.
2. In **Settings → Cantus**, set **Music folder** to that folder.
3. Open the player with the music-note icon in the ribbon, or with **Cantus: Open player** in the command palette.

## Converting to mp3

Turn on **Convert new files to mp3** in the settings, and any audio or video file added to the music folder becomes an mp3 (everything above, plus AIFF from GarageBand, Logic and other Mac apps): the sound is read out with Obsidian's own decoder, encoded at 256 kbps, and saved beside the original, which then goes to your trash. **Convert now** does the same for the files already there.

Formats Obsidian can't decode (wma, wmv, avi, Apple Lossless, ac3, caf, flv, mpg) are left alone. Unfinished downloads (yt-dlp's `….f137.mp4` pieces) are ignored until they're complete.

It runs in the desktop app only, in the background, and takes about 20–30 seconds for a 10-minute track. The mp3 files sync to your phone like any other file.

## Install by hand

Copy `main.js`, `manifest.json` and `styles.css` from the latest release into `<your vault>/.obsidian/plugins/cantus/`, then turn on Cantus in **Settings → Community plugins**.

## Build

```
npm install
npm run build
```

## License

MIT. The mp3 encoder bundled in `main.js` is [lamejs](https://github.com/shijinyu/lamejs) (`@breezystack/lamejs`), a JavaScript port of LAME, licensed under the LGPL 3.0 (see `THIRD_PARTY_LICENSES`).
