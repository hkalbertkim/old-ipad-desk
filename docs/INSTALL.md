# Install Old iPad Desk

**One Mac, one old iPad, same Wi-Fi.** The Mac hosts the screen and controls Music/Calendar. The iPad opens the web app in Safari; no jailbreak is necessary.

> Screenshots below were captured from the running MP Remote at 1024×768 with **sample values**. They show the actual web interface, not native iOS Settings menus. For the older Safari Share menu, follow Apple's original **Share → Add to Home Screen** flow, not newer iPadOS-only controls.

## Steps

- [1. Prepare your Mac](#step-1-prepare-your-mac) — install requirements
- [2. Install and start](#step-2-install-and-start) — four Terminal commands
- [3. Open on your iPad](#step-3-open-on-your-ipad) — Safari and full-screen icon
- [4. Connect Music and Calendar](#step-4-allow-music-and-calendar) — Mac permissions
- [5. Confirm sound and controls](#step-5-test-the-remote) — functional checks
- [Change your setup](CUSTOMIZE.md) — weather, theme, apps and alerts
- [Remove the background services](#remove-the-background-services)

<br />

## Step 1. Prepare your Mac

1. Connect your Mac and old iPad to the **same trusted Wi-Fi**.
2. Open **Terminal** on your Mac (Finder → Applications → Utilities → Terminal).
3. Check that Python 3.11+ is installed with <code>python3 --version</code>. If Python is missing, install it from the [official Python website](https://www.python.org/downloads/macos/).
4. Make sure Xcode Command Line Tools are installed. Run:

~~~sh
xcode-select --install
~~~

If they are already installed, macOS may say the tools are available. That is fine.

**Supported target:** iPad mini 1, iOS 9.3.5 with Safari 9; macOS host recommended on macOS 13 or later. Other old iPads may work but require device testing.

<br />

## Step 2. Install and start

**ZIP route:** Download this repository as a ZIP from GitHub, extract it on the Mac, then open **Install.command** in the extracted folder. If macOS blocks the downloaded script, review it and use the Terminal commands below instead. Do not bypass macOS security prompts for software you have not inspected.

**Terminal route (recommended):** Paste each command into **Mac Terminal**:

~~~sh
git clone https://github.com/hkalbertkim/old-ipad-desk.git
cd old-ipad-desk
./scripts/setup-macos.sh
./scripts/start-macos.sh
~~~

The installer does the following on your Mac:

- Creates the Python environment and installs the Mac stats library.
- Generates a **random private token** and private <code>config.json</code>.
- Finds your current local IP address and prints the two iPad URLs.
- Builds and signs a local **Music** helper and **Calendar** helper.
- Generates local app/website icons, then starts background services.

Example end-of-install message (your IP address will be different):

~~~text
[5/5] Ready
Run ./scripts/start-macos.sh to start background services.

Old iPad Desk — connection check
OK org.oldipaddesk.server
OK org.oldipaddesk.collector
OK org.oldipaddesk.music-bridge
OK org.oldipaddesk.calendar-bridge
HTTP health: 200

Open from your iPad:
  Dashboard: http://192.168.x.x:8090/
  Remote:    http://192.168.x.x:8090/control/
~~~

You can run this check again at any time:

~~~sh
./scripts/doctor.sh
~~~

**Do not copy a sample IP literally.** Use the address printed on your own Mac. Never forward TCP port 8090 to the internet.

<br />

## Step 3. Open on your iPad

1. Connect your iPad to the **same Wi-Fi**.
2. Open **Safari** on the iPad.
3. Type the **Remote** address printed by the installer in Safari's address bar. For example, <code>http://192.168.x.x:8090/control/</code>.
4. Check that the clock, weather and app launcher appear.

![Remote home in Safari, with sample data](screenshots/01-home-light.png)

*The Remote home screen, with test data substituted for personal calendar and Music information.*

### Remove Safari's address bar

5. In iOS 9 Safari, tap **Share** (square with an upward arrow).
6. Select **Add to Home Screen**.
7. Name it **Old iPad Desk** and tap **Add**.
8. Open the new icon on the iPad Home Screen.

For the dashboard page, repeat the same steps with the URL ending in <code>:8090/</code> and name it **Old iPad Dashboard**.

**Older iOS reference:** Apple's iPad user guide describes **Share → Add to Home Screen**. Modern iPadOS guides may show options (such as “Open as Web App”) that are *not available on iOS 9*.
[Apple's older iPad guide](https://cdsassets.apple.com/live/6GJYWVAV/user/ma1569_ipad_2_user_guide.pdf#page=52)

<br />

## Step 4. Allow Music and Calendar

The web page does **not** ask for your Apple Account password. It connects to the Mac's installed Music and Calendar apps.

1. Open **Music** on your Mac.
2. Open Old iPad Desk on the iPad and use the Music controls or **Music Library**.
3. If macOS asks whether the local Music Bridge may control Music, choose **Allow**.
4. When prompted for calendar access on the Mac, choose **Full Access** if you want meeting details and reminders. The helper only reads events.
5. If you denied permission earlier, on the Mac open **System Settings → Privacy & Security → Automation** (Music) and **Calendars** (Calendar). Re-enable access to the relevant bridge.

[Apple: Manage Automation permissions on Mac](https://support.apple.com/en-hk/guide/mac-help/mchl108e1718/mac)

![A sample of the installed app launcher](screenshots/02-all-apps-light.png)

*All Apps uses locally prepared icons; a missing icon falls back to a letter rather than blocking app launch.*

<br />

## Step 5. Test the remote

In the iPad Home Screen web app:

1. Tap **All Apps**. Check all 18 shortcut entries appear.
2. Open **Music Library** and check **Albums, Artists, Playlists and Songs**.
3. Check the currently playing album cover and the playback/volume controls.
4. Tap the **bell** in the top-right, select a tone and use **Enable sound → Preview Sound → Test alert**.
5. Test **Stop Sound** and **Dismiss**. Adjust the iPad's physical volume buttons.

![Meeting Alerts settings](screenshots/05-alert-settings.png)

*The alert settings screen. Siren and other tones are generated in the page; native iPad system tones cannot be selected from Safari.*

**Important:** Older iOS Safari may display an alert without sound until the user taps to unlock Web Audio. Audio is not dependable if the screen is off or the page is suspended.

<br />

## Daily use

- Keep the Mac powered on, logged in, and on the LAN.
- Keep the iPad charged only as needed. Turning off its screen does not uninstall or change the Home Screen icon.
- If the Mac changes networks or its IP changes, update the URL or visit the new address from the iPad.
- Use the moon/sun in the top-right to switch Light/Dark.

See [Change settings](CUSTOMIZE.md).

<br />

## Remove the background services

To stop Old iPad Desk without deleting your files:

~~~sh
./scripts/stop-macos.sh
~~~

To remove automatic startup and its service definitions:

~~~sh
./scripts/stop-macos.sh
rm -f ~/Library/LaunchAgents/org.oldipaddesk.{server,collector,music-bridge,calendar-bridge}.plist
~~~

After stopping the services, you can delete the cloned project folder. This also deletes local settings, cache and helper apps inside the folder. It **does not** remove anything from your Music or Calendar libraries.

If you no longer need the iPad icon, touch and hold the Home Screen icon and delete that web clip.

<br />

## Troubleshooting

See [TROUBLESHOOTING.md](TROUBLESHOOTING.md) for blocked access, permission prompts, missing art, blank playlists or silent alerts.
