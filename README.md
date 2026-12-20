# Old iPad Desk

**Turn an old iPad into a Mac dashboard and remote.** Keep the iPad you already own. Use Safari to see the time, weather, and next meeting; launch Mac apps; browse Music; and receive meeting reminders.

Designed for **iPad mini 1 (iOS 9.3.5 / Safari 9)** and other older iPads. The Mac does the processing; the iPad displays a lightweight web interface. **No jailbreak, App Store download, npm or frontend build is needed.**

> **Status:** Setup and native helper builds tested on macOS. The interface has previously been used on iPad mini 1, but the new public installer and audio configuration still need a full fresh-device acceptance test. Run only on a trusted local network.

**[Install on a Mac](docs/INSTALL.md)** · [Security and LAN-only access](SECURITY.md)

![Old iPad Desk Light home](docs/screenshots/01-home-light.png)

*Actual rendered UI at 1024×768. Personal data was replaced with sample content.*

## Contents

- [Install on a Mac](docs/INSTALL.md) — commands and screenshots
- [Open on your iPad](docs/INSTALL.md#step-3-open-on-your-ipad) — Safari, Home Screen
- [Customize](docs/CUSTOMIZE.md) — weather, shortcuts, appearance, alarm and services
- [Troubleshoot](docs/TROUBLESHOOTING.md) — connection, permissions and silent alerts
- [Security](SECURITY.md) — LAN-only access and private files
- [Credits](#credits-and-license) — license and third-party assets

<br />

## What you get

| Page | Features |
|---|---|
| **Desk** | Large clock, weather, next event, pinned shortcuts, Music dock |
| **All Apps** | 18 shortcuts, search, icon + text rows |
| **Music** | Albums, artists, playlists, songs, current cover, shuffle/repeat and volume |
| **Today** | Upcoming calendar events from macOS Calendar |
| **Alerts** | 10- and 5-minute reminders, Siren, Urgent Chime, Triple Beep, loudness |
| **Dashboard** | CPU, memory, disk, network, battery, history, notes and focus timer |

<details>
<summary>More actual UI screenshots (with sample values)</summary>

| Light All Apps | Dark All Apps |
|---|---|
| ![Light All Apps](docs/screenshots/02-all-apps-light.png) | ![Dark All Apps](docs/screenshots/04-all-apps-dark.png) |

| Dark Home | Meeting Alerts |
|---|---|
| ![Dark Home](docs/screenshots/03-home-dark.png) | ![Alert Settings](docs/screenshots/05-alert-settings.png) |

</details>

<br />

## Install

**Prefer a guided launch?** Download the repository ZIP, extract it on the Mac, then open **Install.command**. macOS may ask you to confirm launching a downloaded script; review the source before allowing it. The Terminal method below is the most predictable and easiest to troubleshoot.

On the Mac that will run Old iPad Desk, open Terminal:

~~~sh
git clone https://github.com/hkalbertkim/old-ipad-desk.git
cd old-ipad-desk
./scripts/setup-macos.sh
./scripts/start-macos.sh
~~~

Setup creates a private random token, downloads/install dependencies, builds the two local macOS bridges, and creates launcher icons locally. It prints the iPad URL. Approve macOS Music and Calendar permissions on the Mac when prompted.

**Full illustrated guide:** [INSTALL.md](docs/INSTALL.md).

<br />

## Requirements

- Mac with **Python 3.11+** and **Xcode Command Line Tools**. Run <code>xcode-select --install</code> if missing. macOS 13+ recommended; earlier systems are not covered by fresh-install QA.
- Old iPad, including **iPad mini 1 on iOS 9.3.5**, connected to the same trusted Wi-Fi/LAN.
- Mac must remain awake and connected. Music and Calendar depend on macOS permissions.
- Mac internet access for package setup and weather. The iPad only connects locally.

**Alarm limitation:** iOS 9 Safari does not support modern Web Push, and audio requires a user gesture. A reminder can appear silently if the audio context was not enabled. When the iPad is locked or Safari is suspended, alert sound is not guaranteed. Do not treat this web app as a critical alarm system.

<br />

## Architecture

~~~text
Mac system metrics ──┐
macOS Music ──────────┤
macOS Calendar ───────┼── Mac Python server :8090 ── local HTTP ── iPad Safari 9
Open-Meteo weather ───┘       + native bridges           Home Screen web clip
~~~

The iPad requires no login to any third-party service. Music playback stays on the Mac. Never expose port 8090 to the public internet.

<br />

## Useful commands

~~~sh
python3 scripts/configure.py --print
./scripts/doctor.sh
./scripts/stop-macos.sh
./scripts/start-macos.sh
~~~

[Change settings](docs/CUSTOMIZE.md) · [Remove services](docs/INSTALL.md#remove-the-background-services)

<br />

## Credits and license

**MIT License**. Retains the original copyright from [LBSiUK/iPad Dashboard](https://github.com/LBSiUK/ipad-dashboard). Old iPad Desk builds on that project for macOS and Safari 9. Weather data is provided by [Open-Meteo](https://open-meteo.com/).

App and website icons are extracted/downloaded **on the user's own Mac during setup** and are not redistributed as source assets. All trademarks belong to their respective owners. Not affiliated with Apple or other listed companies.
