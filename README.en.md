# Salotto

A smart-TV style home screen on a PC connected to a monitor or TV, controlled from your phone.

![Node 22](https://img.shields.io/badge/Node-22-5FA04E?logo=node.js&logoColor=white)
![MIT license](https://img.shields.io/badge/license-MIT-blue)
![Linux](https://img.shields.io/badge/Linux-GNOME%20%2F%20Wayland-333?logo=linux&logoColor=white)

*Italiano: [README.md](README.md). The interface is in Italian.*

![Salotto home on the TV](docs/img/home-tv.png)

## What it does

- Shows a grid of your sites on the TV and opens them in full-screen Google Chrome.
- Your phone becomes the remote (a web app you can add to the home screen): swipe to move, tap for OK.
- A *Mouse* switch turns the surface into a trackpad; there is a keyboard too.
- Manage sites from the phone or the PC: add, rename, reorder.
- Text readable from the couch: a higher starting zoom for every site, adjustable and remembered per domain.
- *Dynamic domain*: finds a site again when its address changes, by checking a signature you choose.
- Volume, audio output, suspend, shutdown and updates from the couch.
- Everything stays local: no account, no external service.

## Requirements

| What | Notes |
|---|---|
| System | Linux (tested on Debian with GNOME/Wayland) |
| Node.js | 22 or later |
| Browser | Google Chrome (`google-chrome-stable`) |
| Virtual mouse | `ydotool` with its user service running and access to `/dev/uinput` |
| Audio | PipeWire (`wpctl`) |
| Phone | Your phone, iPhone or Android, with a modern browser |
| Network | PC and phone on the same local network |

Windows and macOS: experimental. The automated tests run in CI on macOS and Windows too, but nothing has been tried on a real Mac or Windows PC yet (see [Other systems](#other-systems)).

## Installation

System prerequisites first (once, with `sudo`). The `/dev/uinput` permission lets `ydotool` move the cursor without root:

```bash
echo 'KERNEL=="uinput", TAG+="uaccess"' | sudo tee /etc/udev/rules.d/70-salotto-uinput.rules
```

```bash
sudo udevadm control --reload-rules && sudo udevadm trigger
```

```bash
systemctl --user enable --now ydotool.service
```

Install Node.js 22, Google Chrome and `ydotool` with your distribution's package manager (on Debian a recent `ydotool` is in backports).

Then Salotto:

```bash
git clone https://github.com/TheRealMogu/SmartPcTv.git
```

```bash
cd SmartPcTv
```

```bash
./install.sh
```

`install.sh` installs the dependencies, adds **Salotto** to the applications menu and creates the user service with autostart at login, plus the socket that starts Salotto when you open the app on the phone while it is stopped (the PC's address is fixed at install time: a DHCP reservation on the router helps, see [docs/INSTALLAZIONE.md](docs/INSTALLAZIONE.md), Italian). Options: `./install.sh --no-autostart` (no autostart), `./install.sh --uninstall` (removes everything, data stays in `~/.config/salotto/`).

Chrome uses a dedicated profile (`~/.config/salotto/chrome-profile`): your everyday Chrome profile is never touched. Install any extensions (an ad blocker, for example) there, once.

## First start and pairing your phone

1. Open **Salotto** from the applications menu (from the next login it starts by itself).
2. The TV shows a QR code valid for 5 minutes. Scan it with your phone's camera and open the link.
3. Add the page to your home screen (iPhone: *Share → Add to Home Screen*; Android: browser menu → *Add to Home screen*). From then on, the icon is all you need.

The QR code appears by itself on the home whenever no phone is connected (after a restart it gives an already paired phone a few seconds to reconnect) and closes when a phone connects. To pair another phone, use the QR button at the top of the TV home.

## Everyday use

![Remote: surface, Mouse on, keyboard](docs/img/telecomando.png)

| Gesture or button | What it does |
|---|---|
| Swipe on the surface | One step in that direction: the white outline moves between tiles and buttons |
| Tap the surface | OK; during a video, play/pause |
| Back, Home, Play/Pause | Previous page, Salotto home, video |
| Keyboard | What you type appears on the PC right away; *Invio* (Enter) confirms. With a site open, the same panel has a *Zoom* row (− and +) |
| Two fingers | Scroll the page right away, even with Mouse off |
| Mouse | On: drag = cursor, tap = click |
| Vol−, Vol+ | PC volume |

On iPhone (iOS 18 or later) the phone vibrates at each step; turn it off in *Impostazioni, Vibrazione* (settings, vibration).

Settings open from the gear on the home: use them with the remote, or with mouse and keyboard on the PC.

![Settings on the TV](docs/img/impostazioni-tv.png)

- *I miei siti* (my sites): add, edit, reorder, zoom, dynamic domain.
- *Telecomando e telefoni* (remote and phones): pair or remove a phone.
- *Sistema* (system): sleep timer, starting zoom for sites and reset of per-site zoom, audio output, updates, quit Salotto, suspend, shut down.

Details, optional extras (large cursor, keyboard shortcut) and data files: [docs/MANUALE.md](docs/MANUALE.md) (Italian).

## Updating

From the TV: *Impostazioni, Sistema, Aggiornamenti* (settings, system, updates). Salotto shows what is new in the repository you cloned from and starts only after you confirm; at the end it restarts by itself. If a step fails, the previous version stays.

The update runs the code published in the repository: if you use your own fork, protect the account with two-factor authentication.

By hand (also from a version without the button): stop the service and close Salotto's Chrome window (`Alt+F4`).

```bash
systemctl --user stop salotto.service
```

```bash
git pull
```

```bash
./install.sh
```

```bash
systemctl --user start salotto.service
```

If Salotto finds a Chrome from a previous version still open, it tries to close it; if it cannot, it does not open a second one and shows "Chiudi Chrome di Salotto e riavvia" (close Salotto's Chrome and restart) on the TV.

## Security

- The server listens only on `127.0.0.1` and on the PC's local network address, never on `0.0.0.0`. It opens no ports to the Internet.
- Every request needs the token of a paired device; the PC keeps only its fingerprint.
- Local traffic is plain HTTP without TLS: use it on a trusted home network.

Full list of checks and residual risks: [docs/SICUREZZA.md](docs/SICUREZZA.md) (Italian).

## Other systems

| System | Install | Status |
|---|---|---|
| Linux (Debian, GNOME/Wayland) | `./install.sh` | Tested |
| macOS | `./install.sh` | Experimental: automated tests green in CI, not tested on a Mac |
| Windows 10/11 | `install.ps1` | Experimental: automated tests green in CI, not tested on Windows |

Every installer has a dry-run mode (`--dry-run` / `-DryRun`) and an uninstall option; commands that need privileges are printed, never run. Final check: `npm run doctor`. Details: [docs/INSTALLAZIONE.md](docs/INSTALLAZIONE.md); status and analysis: [docs/MULTIPIATTAFORMA.md](docs/MULTIPIATTAFORMA.md) (Italian).

## License

MIT © Luca Magugliani. See [LICENSE](LICENSE). To contribute: [CONTRIBUTING.md](CONTRIBUTING.md).
