# PikPak on a Samsung TV

**English · [中文](README.zh.md)**

An unofficial PikPak client for Samsung Tizen TVs. Sign in by scanning a QR code with your phone, then browse your
drive with the remote and play straight from it. It plays while it downloads, so a multi-gigabyte film starts in
seconds and you can jump anywhere in it. The TV talks to PikPak directly, with no server in between, and your sign-in
stays on the TV.

A typical use: drop a magnet link into PikPak on your phone, and when it's done, open it on the TV. No casting, and
the phone is free. Where you stopped is shared with PikPak itself: start on the phone, carry on on the TV, or the
other way round.

> **The interface is in English or Chinese.** It follows the TV's system language; Settings → Language switches it.

> **Not affiliated with PikPak or Samsung.** A personal project, MIT licence.
> Sister projects: [telegram-tizen](https://github.com/titlog/telegram-tizen),
> [bilibili-tizen](https://github.com/titlog/bilibili-tizen), [douyin-tizen](https://github.com/titlog/douyin-tizen).

![Your files](docs/screenshots/en-01-files.jpg)

*All files: folders and videos, three to a row; ones you have started show a progress bar.*

| | |
|---|---|
| ![The menu](docs/screenshots/en-02-menu-bar.jpg) | ![Playing a film](docs/screenshots/en-03-player.jpg) |
| Press Left for the menu: continue watching, recently added, all files, starred, cloud downloads, search | A 1080p MKV with one of the subtitle tracks inside the file |
| ![The hold-OK menu](docs/screenshots/en-04-options.jpg) | ![Cloud downloads](docs/screenshots/en-05-cloud.jpg) |
| Hold OK while playing: quality, subtitles, audio track, speed, picture size | Cloud downloads with their progress; the first card adds a magnet link |

> The account, file names, sizes and dates in the screenshots are made up (`test/readme-shots.mjs` replaces PikPak), and
> the player shows a short excerpt. The films are Blender open movies, © Blender Foundation / Blender Studio, CC BY 2.5–4.0:
> [Sintel](https://durian.blender.org/), Big Buck Bunny, Tears of Steel, Spring, Sprite Fright, Charge, Elephants Dream,
> Coffee Run and Caminandes 3. Licences per film are in `test/readme-shots.mjs`.

## What it does

- **QR sign-in.** The code opens PikPak's own confirmation page on your phone, so you never type a password on the TV.
- **Continue watching** is PikPak's own play history, the same one your phone shows. **Recently added** has whatever
  your cloud downloads and uploads just brought in.
- **All files** opens folders like a file manager: newest first at the top level, by name inside folders (or pick an
  order in Settings). Only folders and videos are listed; the stray `.txt` and `.url` files that come with torrents
  aren't.
- **Cloud downloads**: progress of what PikPak is fetching, refreshed while you watch. You can paste a magnet link or a
  web address on the TV too, though it's easier on the phone.
- **Plays the original file**: MP4, MKV, WebM and MPEG-TS, with H.264, HEVC (10-bit included), VP9 and AV1 video, and
  AAC, AC-3, E-AC-3, MP3 and Opus audio.
- **Falls back to PikPak's converted versions** when the TV can't play the original: AVI, WMV, RMVB, FLV and other
  containers, or films whose only sound is DTS or TrueHD, which these TVs can't decode. You can also pick a lower
  quality yourself, and when playback keeps stalling the app suggests one.
- **Several connections at once.** PikPak's servers are far from many places, and a single connection is slow over that
  distance. The app reads each film over up to six connections, puts the pieces back in order, and moves to another
  server when one stops answering.
- **Subtitles** from three places: tracks inside the file (SRT, ASS and PGS image subtitles in MKV, mov_text in MP4),
  `.srt` / `.ass` / `.vtt` files in the same folder, and PikPak's own subtitle library. Files are matched by name or
  episode number, and UTF-8, UTF-16, GBK and Big5 are detected. They turn on by themselves when the dialogue isn't in the
  interface language, and their timing can be shifted in 0.5 s steps.
- **Audio tracks**, **playback speed** from 0.5x to 2x, and **picture size** (fit, zoom to fill, stretch) in the hold-OK
  menu. Quality, audio and subtitle choices are remembered per film.
- **Series play the next episode**, with an 8-second countdown. Episode numbers are read from names such as `S01E03`,
  `EP03`, `[03]`, `Show - 03`, `03.mp4` and `第3集`.
- **Search** your whole drive by name.
- **Hold OK on a file** to star it, play it from the start, or delete it (it goes to PikPak's trash, where you can
  restore it).
- **Self-update**: a newer signed version is downloaded in the background and runs from the next launch.
- **Diagnostic logs**: when something goes wrong, the app sends the developer what's needed to find out why, and nothing
  that identifies you: no file names, no account, no links. Settings switches it off. Error screens and Settings show a
  QR code that opens a new GitHub issue with the TV's code filled in, so the report and the log can be matched.

## The remote

| Where | Button | Does |
|---|---|---|
| Grid | arrows, OK | move, open or play |
| Grid | Left on the first column | open the menu |
| Grid | **hold OK** | star, play from the start, delete, sort |
| Grid | Channel up / down | jump four rows |
| Grid | Back | up one folder; at the top, twice to quit |
| Player | OK, or Play/Pause | pause / resume |
| Player | **hold OK** | menu: quality, subtitles, subtitle timing, audio, speed, picture size, next episode |
| Player | Left / Right | −/+ 15 s; keep holding and the steps grow up to 5 min |
| Player | Up / Down, or Fast-forward / Rewind | +/− 1 min; holding grows up to 15 min |
| Player | Channel up | next episode |
| Player | Back | back to the list (your position is saved) |

Seeks are applied 0.7 s after you stop pressing, so you can press several times and only download once.

## Will it run on my TV

| | |
|---|---|
| **Developed on** | Samsung 2023 65" **CU7090**, firmware Tizen 9.0 (Chromium 120) |
| **Minimum** | Tizen 5.0 (roughly 2019 models onwards); an older set says so when the app opens |
| **Your model** | Whether it works or not, please open an issue with your model and firmware version (Settings → Support → About This TV) |

PikPak isn't available in every region. If its app or website doesn't open on your network, this won't connect either.

## Install

Samsung's store does not accept third-party clients, so this is sideloaded. **You only do this once**; after that the
app opens from the TV like any other and updates itself.

**First, on the TV:** enable Developer Mode (on the Apps screen type `12345` on the remote, switch it on, and set Host
PC IP to the computer or phone you install from), then **power-cycle the set** (unplug it). You also need a Samsung
account (free): the first install asks you to sign in to get this TV a certificate.

### Release package

1. Install [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung/releases) (Windows, macOS, Linux or Android) and
   open it.
2. Pick your TV, or type its IP.
3. Find **PikPak** in its app list (the community catalog) and install it.
4. Open PikPak on the TV and scan the code with your phone's camera.

The catalog picks up the latest release from here once a day. For a version it has not picked up yet, or a specific
one, download `pikpak-tizen-<version>.wgt` from [Releases](https://github.com/titlog/pikpak-tizen/releases/latest)
and choose a custom `.wgt` in step 3 instead.

**Only an iPhone?** Apps2Samsung has no iOS version; borrow a computer for the install. It is needed once.

### From source

You need macOS, Node, and the [Tizen Studio](https://developer.tizen.org/development/tizen-studio/download)
command-line tools. The TV setup and the Samsung certificate are shared with
[bilibili-tizen](https://github.com/titlog/bilibili-tizen): follow its
[From source](https://github.com/titlog/bilibili-tizen/blob/master/README.en.md#from-source) section once, up to and
including `zsh tools/setup.sh`. Then:

```bash
git clone https://github.com/titlog/pikpak-tizen.git && cd pikpak-tizen
(cd tools && npm install)
zsh tools/deploy.sh          # checks, signs, installs and launches
```

> **Don't switch between the two.** They are signed with different certificates, and the TV will not let one replace the
> other. To switch, delete the app on the TV first, which clears the sign-in.

## Account and privacy

- The sign-in is stored on the TV and goes to PikPak only. Settings → Sign out removes it, together with everything the
  app remembers about what you watched.
- The app reads your drive and your play history. It changes something only when you ask: starring, deleting, adding a
  link. It also reports how far you got in a film, as PikPak's own apps do.
- Anyone holding the remote can open your drive on that TV.
- Built from source, the app sends diagnostic logs just like the release package. Switch it off in Settings, or put
  `PP_DIAG_TO=off` in `~/.pikpak-tizen.conf` and builds from that computer send nothing.

## Debugging and tests

```bash
node tools/collect.mjs       # terminal 1: receives the TV's logs on port 8095
zsh tools/deploy.sh          # terminal 2
```

No PikPak account is needed to work on it. `test/fake.mjs` imitates PikPak and its servers, including expired links,
cut connections, servers that never answer, and the distance to them.

| | |
|---|---|
| `test/ui.mjs` | the whole app in Chromium against the imitation, driven by key presses, with screenshots (`ONLY=play` for one part) |
| `test/cdn.mjs` | the multi-connection reader, byte for byte, over modelled lines |
| `test/live.mjs` | the sign-in code and request signing against the real PikPak, without an account |
| `test/lan.mjs` + `deploy.sh --walk` | the same walk on a real TV, over your home network |
| `test/i18n.mjs` | every interface string has an English translation |
| `tools/update-verify.mjs`, `tools/diag-verify.mjs` | the self-update and what the diagnostic logs may contain |
| `test/readme-shots.mjs` | retakes the screenshots above (`UILANG=en` for these) |

The tests need Playwright and ffmpeg. Conclusions and how to debug are in [`CLAUDE.md`](CLAUDE.md) (Chinese).

## Layout

```
app/js/app.js       screens and remote keys: sign-in, grid, player, menus, subtitles, next episode
app/js/pikpak.js    PikPak: device sign-in, token refresh, listing, playback links, history, cloud downloads
app/js/cdn.js       reads a file over several connections; expired links, silent servers
app/js/player.js    Media Source playback engine; mp4.js, mkv.js, ts.js, frag.js unpack the containers
app/js/subs.js      subtitles: files, embedded text, PGS, rendering
app/js/store.js     what the TV remembers: positions, choices per film
app/js/boot.js      which code this launch runs: the package's, or a newer signed version
app/js/update.js    self-update: check, download, verify the signature
app/js/diag.js      diagnostic logs: an identity-scrubbed ring
tools/              deploy, release package, self-update, log collector
test/               desktop tests and the imitation PikPak
update/             the self-update's signed manifest and bundle
```

## Thanks

PikPak has no public API documentation. What this client knows about it comes from
[rclone](https://github.com/rclone/rclone)'s PikPak backend and
[pikpak-kotlin](https://github.com/NihilDigit/pikpak-kotlin) with its wiki of dated measurements, both MIT licensed. The
idea came from [an issue](https://github.com/titlog/telegram-tizen/issues/13) in telegram-tizen.

## Licence

MIT. PikPak is a trademark of its owner; this project is not affiliated with it.
