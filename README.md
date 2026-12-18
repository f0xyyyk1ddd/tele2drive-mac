<p align="center">
  <img src="assets/icon.png" width="128" alt="Tele2Drive icon">
</p>

<h1 align="center">Tele2Drive for macOS</h1>

<p align="center">
  <b>Mount your Telegram account as a native drive in Finder on macOS.</b><br>
  Files are stored in a private channel of your own Telegram account — no FUSE or kernel extensions required.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.11.1-2AABEE?style=for-the-badge" alt="Version 0.11.1">
  <img src="https://img.shields.io/badge/macOS-12%2B-000000?style=for-the-badge&logo=apple" alt="macOS">
  <img src="https://img.shields.io/badge/Mount-Native%20WebDAV-3DFF9A?style=for-the-badge" alt="Native WebDAV">
</p>

> [!IMPORTANT]
> **Unofficial macOS fork.** Based on [dimzfrantic/Tele2Drive](https://github.com/dimzfrantic/Tele2Drive), which is an English fork of [Xerife TeleDisco](https://github.com/XerifeTech-code/xerife-teledisco) by **Xerife Tech**. All credit for the original core engine goes to the original authors.

> [!WARNING]
> **Beta software:** test with files you have backed up elsewhere. Do not keep your only copy of irreplaceable data here.

---

## What's different in this macOS fork

- **Zero-dependency native mount:** uses macOS's built-in `mount_webdav` to mount your Telegram drive at `~/Tele2Drive` and open directly in **Finder** — no `WinFsp`, `macFUSE`, or `sudo` needed.
- **Optional `rclone` + `FUSE-T` / `macFUSE`:** if `rclone` and `FUSE-T` or `macFUSE` are installed, Tele2Drive automatically uses `rclone mount` with optional VFS disk caching.
- **Clean Telegram channels:** macOS Finder metadata files (`.DS_Store`, `._*`, `.Spotlight-V100`, `.Trashes`, `.fseventsd`) are handled ephemerally in memory and never uploaded to Telegram.
- **Localhost token security:** the local WebDAV server (`127.0.0.1`) is protected with a per-session random URL token prefix (`/_dav/<token>/`) compatible with `mount_webdav`.
- **macOS desktop integration:** menu bar tray icon, `Open in Finder`, Login Items (`openAsHidden`), and `electron-builder` `.dmg` / `.zip` packaging (`npm run dist:mac`).

---

## Features

- **Easy sign-in:** QR code (default) or phone number + two-step verification (2FA).
- **Encrypted credentials:** `api_hash`, Telegram session, and encryption key are stored encrypted via macOS Keychain (`safeStorage`).
- **Large files:** files over 1.9 GB are automatically split into parts across Telegram messages and seamlessly reassembled on read.
- **Optional AES-256 encryption:** encrypt every file locally before upload so only scrambled chunks with random names live on Telegram.
- **Folders = private channels:** each folder created in the drive becomes a private Telegram channel (and vice versa), with move/rename operations updating only the index.
- **Telegram Sync:** pull existing media/files from Saved Messages, groups, and channels into organized folders (`Photos`, `Videos`, `Music`, `Documents`, `Programs`, `Archives`, `Other`) on a schedule.

---

## Quick Start

### Requirements
- macOS 12+ (Intel or Apple Silicon)
- Node.js 20+ (`npm`)
- A Telegram account and your own `api_id` / `api_hash` from [my.telegram.org](https://my.telegram.org) (*API development tools*)

### Run from source
```bash
git clone https://github.com/f0xyyyk1ddd/tele2drive-mac.git
cd tele2drive-mac
npm install
npm start
```

### Build `.dmg` / `.zip`
```bash
npm run dist:mac
```
The packaged app and disk image will be created in `dist/`.

### Run tests
```bash
npm test
```
Runs unit and integration suites, including the live macOS `mount_webdav` read/write/move/delete test (`test/test-drive.js`).

---

## First-Time Setup

1. Launch **Tele2Drive**.
2. Paste your `api_id` and `api_hash` from [my.telegram.org](https://my.telegram.org).
3. Scan the **QR code** from Telegram on your phone (*Settings → Devices → Link Desktop Device*) or sign in by phone number.
4. Tele2Drive creates a private **Tele2Drive** channel and mounts the drive at `~/Tele2Drive`. Click **Open in Finder** to start using it.

---

## Credits & License

- Original project: [Xerife TeleDisco](https://github.com/XerifeTech-code/xerife-teledisco) by **Xerife Tech**
- English Windows fork: [dimzfrantic/Tele2Drive](https://github.com/dimzfrantic/Tele2Drive)
- macOS port: [f0xyyyk1ddd/tele2drive-mac](https://github.com/f0xyyyk1ddd/tele2drive-mac)

See [LICENSE](LICENSE) for license details.
