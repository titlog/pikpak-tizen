# PikPak client for Samsung TVs (Tizen)

Documentation in this repository is written in English; quoted log lines and UI strings stay in Chinese.

Origin: issue #13 of telegram-tizen (2026-12-25) — drop a magnet link into PikPak on the phone, then open it directly on the TV
and watch, without casting.

For the platform conclusions (device, certificates, deployment, log channel, the MSE and CSP pitfalls) see
`../tizen-tv-notes/README.md` and `../telegram-tizen/CLAUDE.md`; they are not repeated here, this file only records what is
PikPak's own. **Only conclusions and pointers, no running log of events.**

```
app/js/app.js      UI and remote: QR sign-in, the column on the left, grid, playback overlay, the hold-OK menu, subtitles, next episode
app/js/pikpak.js   PikPak API: device-code sign-in, renewal, captcha tokens, directory listing, playback addresses, playback history, cloud downloads, cloud subtitles
app/js/cdn.js      CDN → data source for the playback engine: fetches over several connections at once, joins in order, refetches the address on expiry, switches host
app/js/store.js    local records (how far watched, the choices for each film) and the file-header cache (IndexedDB)
app/js/player.js   playback engine (MSE), brought over from telegram-tizen 1.4.3 together with mp4.js mkv.js ts.js frag.js subs.js; the dates and TV codes in the comments are from there
app/js/boot.js     which code runs this time: the installed package's, or an update bundle whose signature has been verified. The public key is here; it and config.js are never shipped with an update; **add new scripts to its SCRIPTS**
app/js/update.js   checks for a new version, downloads, verifies the signature, stores it in localStorage; switches to it on wake
app/js/diag.js     diagnostic log: every line goes into a ring with identity removed, uploaded on an incident or manually; the receiving end is shared with several sibling projects (../bilibili-tizen/server)
app/js/i18n.js     Chinese / English, the original Chinese sentence is the key
app/js/compat.js   AbortController, missing in Chromium 63 (Tizen 5.0)
app/js/selftest.js self-test on the TV, runs only with deploy.sh --walk / --speed / --probe
test/fake.mjs      a fake PikPak (API + CDN) that can produce expired signatures, cut connections, hosts that make no sound, throttling
test/lan.mjs       the same fake PikPak opened as a LAN service that the app on the TV connects to; slowed down to "160ms round trip, 1.2MB/s per connection" (RTT= RATE=)
test/desk.mjs      runs the TV self-test script on the desktop first
test/ui.mjs        walks through the whole app on the desktop (including the auto-update from start to finish); ONLY=<section> runs just that section, LOG=1 shows the app log, screenshots in logs/ui-*.png
test/cdn.mjs       checks the data source byte by byte against made-up lines; test/live.mjs checks the sign-in code and the signature against the real PikPak without signing in
```

## Needed every time

```bash
node test/ui.mjs                               # after changing the UI, API, data source or engine; test clips: see below
node test/i18n.mjs                             # after changing text in the UI (deploy.sh gates on it too)
node tools/collect.mjs | tee -a logs/app.log   # collector :8095, start it first
zsh tools/deploy.sh                            # check, sign, install, launch; TV and certificate settings come from ~/.bilibili-tizen.conf
node test/lan.mjs & zsh tools/deploy.sh --walk # walk-through on the TV without an account (about 3 minutes, 56 steps, all passed 2026-12-27); put the normal build back afterwards
zsh tools/deploy.sh --probe                    # real account: how fast the real CDN is, original and transcoded, AVPlay; needs QR sign-in; put the normal build back afterwards
```

- Test clips don't go into the repository: `test/media/tg` is a link pointing to `../telegram-tizen/test/media`, and the others are cut and converted with ffmpeg from `a_h264_fast.mp4` there (a TS in H.264 High with one keyframe per 250 frames is what PikPak's transcoded tiers look like).
- **While the TV is in standby, installing works and launching works, but the app is suspended one second later**, and the log breaks off at the beginning. Look at `PowerState` in `curl http://<TV>:8001/api/v2/` first.
- A test build must not stay on the TV. Commit messages in English, without Claude attribution; commit only when the user has said so.
- Tokens, sign-in codes, signed addresses and magnet links must not appear in the log; wrap file names and search terms in `Diag.priv()`. `test/ui.mjs` gates on the first three.

## PikPak's rules

Sources: rclone's pikpak backend, NihilDigit/pikpak-kotlin and its wiki (all MIT). Piko is AGPL: **read only, don't copy**.
What is marked "measured" below we measured ourselves; the rest is what is written there.

- **Sign-in uses a device code** (RFC 8628): ask `user…/v1/auth/device/code` for a code, open `mypikpak.com/drive/qr-login?…&user_code=…` on the phone to confirm, and the TV polls `/v1/auth/token`.
  The code is valid for 300 seconds, asked every 2 seconds (measured); without confirmation it returns 4050. The identity is the Android client's set: only that one works with device codes, and it doesn't use up the 25% of traffic for "third-party apps".
- The refresh token is **exchanged for a new one on every use**; save it immediately after renewing. Only an answer that means it is really dead (4126 / invalid_grant / 401) goes back to the QR page; offline, rate limiting and 5xx keep the sign-in; any other 4xx three times in a row also goes back to the QR page.
- **Renewal doesn't carry `client_secret`** (2026-12-29): with a browser UA and that included, it is always 403 `permission_denied`. 1.0.0 carried it, and about two hours after signing in nothing could be played (NGMD-3MT4).
- The device ID goes with the sign-in: asking for the code, renewal and captcha tokens all use the same one.
- When the API returns `error_code 9` + `captcha_…`: ask for a captcha token by "method:path" (`captcha_sign` = round after round of MD5 with the salts) and resend once. 9 is also used for other errors, so check whether `error` begins with captcha.
- The four root domains (mypikpak.com / .net, pikpak.me, pikpakdrive.com) are the same service; switch when one can't be reached.
- **There is no API to search by name**: fetch the whole list with `parent_id=*` and search it ourselves.
- Playback history is in `/drive/v1/events` (`TYPE_PLAY`), one entry per file, the same history as on the phone; a second report within 5 seconds is thrown away.
- Playback addresses are valid for about 24 hours; once expired, the CDN returns a 403 with an empty body. There are two copies of the original (the members' one is much faster); the transcoded tiers are MPEG-TS (H.264 + AAC).

## CDN and playback

- Neither the API nor the CDN **sends CORS headers**: in the widget XHR and fetch can read the responses anyway, and the status code of the CDN's 403 can be read too (measured on the TV 2026-12-27). Desktop tests need `--disable-web-security`.
- From the Netherlands the round trip is about 160ms and the TLS handshake about 0.35 seconds (measured on the development machine), so one connection can't be fast — which is why `cdn.js` fetches concurrently, with no more than 6 connections in total for the whole film (the engine sometimes reads along two paths at once, and counting each separately would exceed that).
  The CDN only speaks HTTP/1.1 (measured), and the browser opens at most 6 connections to one host; for one signed address the server allows at most 8, beyond that it returns 503.
- **Concurrent Range requests must carry `Cache-Control: no-cache`** (2026-12-27): the browser's HTTP cache locks per address, and without it the requests queue one after another,
  6 connections equal 1, and the average 1 second to the first byte is all queueing. On desktop Chrome, 24 pieces of 256KB: 3.7 seconds without, 0.6 seconds with; the `no-store` request header doesn't help, `fetch`'s
  `cache: "no-store"` does. At first, seeing "at most 2 at once" on the server side, we thought the Samsung TV limited the number of connections and wanted to get around it by spreading over the four root domains —
  desktop Chrome also showed 2, and only then was it clear that it had nothing to do with the TV. `test/cdn.mjs` gates on this header.
- Measured on the TV (2026-12-27, `--speed`, 160ms round trip, 1.2MB/s per connection): 1 connection 0.81 MB/s, 6 × 256KB 3.8, 6 × 1MB 6.05; 4K 10-bit HEVC (16 Mbps) first picture in 1.5–2.4 seconds,
  continuous playback without dropped frames.
- It finds the piece size by itself (the tuner in `cdn.js`): starts at 256KB, grows only if larger really is faster, 1MB at most. Some machines throttle to tens of KB/s as soon as one request exceeds 256KB (wiki 11-10).
- An address on `dl-z01a-*` can still be fetched after switching to another host of the same family; **`dl-a10b-*` must not be switched**, it returns 206 but empty.
- Which copy to play: the one chosen last time → the original → for containers the engine can't take apart (avi, wmv, rmvb…), codecs it can't decode, and files whose only audio is DTS / TrueHD, the largest transcoded tier instead.

- `finish()` makes sure which film it is for (2026-12-27): when switching films just as the previous one had finished fetching, it used to end the next film's MediaSource. telegram-tizen changed this the same day too.

## How far watched

Recorded locally every 5 seconds (`Store`, by the content ID gcid, so it is still recognised after deleting and saving again), reported to PikPak every 30 seconds, plus once on pause and on exit. **A report that comes too soon waits until a full 6 seconds have passed**:
when exiting right after pausing, that last position used to be dropped by the server without a sound (caught by the TV walk-through).

## Releasing

1. Change the version number in `app/config.xml` and `PACKAGED_FALLBACK` in `app/js/boot.js` (they must match), commit (in English, ending with "; x.y.z").
2. `node tools/update-release.mjs`, `git add update && git commit -m "Update bundle x.y.z" && git tag vx.y.z && git push origin master vx.y.z`
   — the tag must be pushed together with it: the manifest is fetched from master, the update bundle from the tag.
3. `zsh tools/release.sh` produces `dist/pikpak-tizen-x.y.z.wgt` (it runs all checks and the desktop walk-through first, and reads the package back to verify it after signing), then `gh release create`, with notes in English first, `---`, then Chinese, and the sha256 last.
4. Purge jsDelivr's cache and check that all three update addresses have reached the new version.
- Apps2Samsung's community catalog needs no attention (included since 2026-12-27, the installation method recommended in the README): it fetches the new wgt by itself every day from `releases/latest`, picking the asset by `pikpak-tizen-.*[.]wgt$`, so the wgt must always be called `pikpak-tizen-<version>.wgt`.
- The signing private key and its password are in `~/.pikpak-tizen-update-key.pem` and `~/.pikpak-tizen-update-password`, and **do not go into the repository**; if they are lost, TVs that already have the app will never receive an update again.
- The release package must not be signed with `SamsungBili` (the certificate contains the account email, real name and DUID); `release.sh` uses a one-off author certificate and reads the package back to verify it.

## Not yet clear

- Real account: how fast the real CDN is when fetched from the TV, the speed-limit parameters in the signed address, whether the transcoded tiers are all there, what the cloud subtitles contain (`--probe`).
