# Salotto

A smart-TV style home screen for a Debian mini PC, driven from your phone as remote control, trackpad and keyboard, with a real Chrome behind it.

![Node 22](https://img.shields.io/badge/Node-22-5FA04E?logo=node.js&logoColor=white)
![MIT license](https://img.shields.io/badge/license-MIT-blue)
![Linux](https://img.shields.io/badge/Linux-Debian%2013-A81D33?logo=debian&logoColor=white)

*Italian is the primary language: see [README.md](README.md). Screens in the images are in Italian.*

![Salotto TV home](docs/img/home-tv.png)

## In 30 seconds

- **What it does**: shows a home with your sites on the TV and opens them in full-screen Chrome.
- **How you use it**: the phone is the remote. A QR code pairs it, then the home-screen icon is enough.
- **What you need**: a Linux PC (tested on Debian 13 with GNOME on Wayland), Node 22 and Google Chrome.
- **Where it runs**: entirely locally. No account, no external service.

## Contents

[Features](#features) · [How it works](#how-it-works) · [Requirements](#requirements) · [Installation](#installation) · [First start](#first-start-and-qr) · [Remote](#the-remote) · [Sites](#managing-sites-and-dynamic-domain) · [TV settings](#settings-on-the-tv) · [Security](#security) · [Troubleshooting](#troubleshooting) · [Roadmap](#roadmap) · [License](#license)

## Features

| Feature | Detail |
|---|---|
| TV home | Grid of your sites, clock, phone status, QR, settings, power |
| Simple remote | One large surface: swipe to move, tap for OK. Seven keys below |
| Mouse | A switch: the surface becomes a trackpad (drag, tap, two fingers to scroll) |
| Haptics | One tap per step and per OK, two at the edge (iPhone with iOS 18 or later) |
| Sites | Add, rename, reorder, remove, per-site zoom |
| Dynamic domain | Finds a site that changes address, starting from a signature |
| TV-sized settings | Driven with arrows and OK, or with mouse and keyboard on the PC |
| System | Sleep timer, audio output, suspend, quit, power off |

![TV settings](docs/img/impostazioni-sistema.png)

## How it works

```mermaid
flowchart LR
  A[Phone<br/>web app] -- Wi-Fi, WebSocket --> B[Node server<br/>Salotto]
  B -- DevTools --> C[Chrome<br/>dedicated profile]
  B -- uinput, wpctl, systemctl --> D[Linux<br/>Debian + GNOME]
  C --> E[TV]
  D --> E
```

The phone only talks to the Salotto server. The server reads the active Chrome tab and moves the system cursor.

## Requirements

| Item | Notes |
|---|---|
| System | Debian 13 with GNOME on Wayland (tested). Similar distributions should work |
| Node.js | 22 or later |
| Browser | Google Chrome (`google-chrome-stable`) |
| Virtual mouse | `ydotool` and access to `/dev/uinput` |
| Audio | PipeWire with `wpctl` |
| Network | PC and phone on the same local network |

## Installation

```bash
git clone https://github.com/TheRealMogu/SmartPcTv.git
cd SmartPcTv
npm ci
./install.sh
```

<details>
<summary>Installation details</summary>

System prerequisites are installed once, by hand, with `sudo`:

| Item | Why |
|---|---|
| Node.js 22, Google Chrome | the server and the browser |
| `ydotool` from `trixie-backports` and `systemctl --user enable --now ydotool.service` | move the cursor on Wayland |
| udev `uaccess` rule on `/dev/uinput` | `ydotoold` runs without root and without the `input` group |

`install.sh` adds Salotto to the application menu, creates the user service `salotto.service` and the login autostart. It can be re-run after every update.

Options: `--no-autostart` skips autostart, `--uninstall` removes everything and keeps your data.

Chrome only uses the dedicated profile `~/.config/salotto/chrome-profile`. Install ad blockers there, once. Your personal profile is never touched.

</details>

### Updating

On the TV: *Settings, System, Updates* (*Impostazioni, Sistema, Aggiornamenti*). Salotto looks at `origin`, lists the new commits on the current branch and installs them (`git pull --ff-only`, plus `npm ci` if `package-lock.json` changed) only after you confirm, then restarts its service. It only works from the TV or the PC, never from a phone, and does not start if project files have local changes. If a step before the restart fails, the previous version stays in place.

Updating runs the code hosted on GitHub: protect that account with two-factor authentication.

## First start and QR

On first start the TV shows a QR code valid for 5 minutes. Scan it with the camera, open the link and choose *Share, Add to Home Screen*.

The QR code pops up by itself only when no phone is paired. It is always available from the QR button in the TV top bar. "This PC" does not count as a phone.

## The remote

![Remote: surface, Mouse on, keyboard](docs/img/telecomando.png)

| Gesture or key | What it does |
|---|---|
| Swipe on the surface | One step in that direction: the white ring moves between cards and buttons |
| Tap the surface | OK: clicks the ringed element; during a video, play/pause |
| Back, Home, Play/Pause | Previous page, Salotto home, video |
| Keyboard | Opens a field: what you type appears on the PC at once. *Invio* confirms, *Chiudi* keeps the text |
| Mouse | On: drag = cursor, tap = click, two fingers = scroll. Stays on until you turn it off |
| Vol−, Vol+ | PC volume |

If the next element is off screen, Salotto brings that element into view. If there is nothing further, the ring stays and the phone gives two taps. While a video is playing or full screen, arrows go straight to the player: left and right usually skip a few seconds.

Haptics can be turned off in *Settings, Vibrazione*. They need an iPhone with iOS 18 or later; elsewhere nothing happens. Per-site zoom is in the site's own page.

## Managing sites and dynamic domain

Sites are managed in *Settings, My sites*, from the phone or the PC. It starts with a few tiles for common public services (video, streaming): just a starting point, edit or remove them freely. No Dynamic domain settings are preconfigured: you enter the signature, fallbacks and reference pages yourself.

With *Dynamic domain* you set a **signature**: words that appear on the real page. If the address changes, Salotto tries the last good one, the history, fallback addresses and reference pages. It never opens an address whose page does not contain the signature.

## Settings on the TV

The gear in the home top bar opens TV-sized settings. Sections: My sites, Background, Remote and phones, Audio, System.

| Key | Action |
|---|---|
| Arrows | Move focus (always visible) |
| OK | Choose; held on a site, it reorders it |
| Back | Back to the section, then to Home |

A Compact mode, denser, is available for working from the PC.

## Security

<details>
<summary>Local network only, tokens, what Salotto does not do</summary>

- The server listens on `127.0.0.1` and on the local network address, never on `0.0.0.0`.
- Every request and every WebSocket needs the token of a paired device, even from the PC. `Host` and `Origin` are checked too.
- Each device has its own token. Only its fingerprint is stored (`devices.json`, mode 0600).
- After too many wrong attempts the address is blocked for one minute.

**What it does not do**: it opens no port towards the Internet, does not change the firewall or system services, collects no data and contacts no external server (apart from the sites you open, the dynamic-domain search and `origin` when you look for updates). Local traffic is plain HTTP, without TLS: fine on a trusted home network.

To remove a phone: *Settings, Remote and phones, Remove*. Full table of checks in [docs/SICUREZZA.md](docs/SICUREZZA.md) (Italian).

</details>

## Troubleshooting

<details>
<summary>Symptom, cause, fix</summary>

| Symptom | Cause | Fix |
|---|---|---|
| `EBADENGINE` during `npm ci` | Node older than 22 | Install Node 22. With `fnm`: `fnm install 22` and `fnm use 22`, without changing the default |
| The cursor does not move | `ydotoold` stopped or no access to `/dev/uinput` | `systemctl --user status ydotool`, then check the udev rule |
| The phone says "Reconnecting…" | PC suspended or different network | Wake the PC; check both are on the same network |
| The PC does not wake up | Wake-on-LAN not enabled | Ethernet cable, BIOS option, `npm run wol:apply` and a Wake-on-LAN app on the phone |
| The QR code does not show | A phone is already paired | Use the QR button in the TV bar |
| Arrows do not follow a site well | The site has its own navigation | Turn on *Usa navigazione del sito* in the site's page, or use Mouse |

</details>

## Uninstall

<details>
<summary>How to remove Salotto</summary>

```bash
./install.sh --uninstall
```

Removes the icon, autostart and service. Data stays in `~/.config/salotto/`: delete it by hand to remove it entirely.

</details>

## Other documents

[docs/MANUALE.md](docs/MANUALE.md) (Wake-on-LAN, data, environment variables, Italian), [docs/SPEC.md](docs/SPEC.md), [docs/ROADMAP.md](docs/ROADMAP.md).

## Roadmap

Windows 11 and macOS: code for both exists (`src/platform/`, `install.ps1`, `install-macos.sh`) but **has not been tried on real machines**, so it is not declared supported. Status and analysis in [docs/MULTIPIATTAFORMA.md](docs/MULTIPIATTAFORMA.md) (Italian).

## License

MIT. See [LICENSE](LICENSE). To contribute: [CONTRIBUTING.md](CONTRIBUTING.md).
