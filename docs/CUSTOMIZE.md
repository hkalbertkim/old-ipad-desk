# Change your settings

Old iPad Desk separates **device settings** (configured on the Mac), **appearance** (set on each iPad), and **advanced shortcuts** (fixed app allowlist in the Mac source).

## Contents

- [Weather and location](#weather-and-location)
- [Calendar](#calendar)
- [Light and Dark](#light-and-dark)
- [Alarm sounds and volume](#alarm-sounds-and-volume)
- [Mac and iPad addresses](#mac-and-ipad-addresses)
- [Apps and shortcuts](#apps-and-shortcuts)
- [Restart, update or stop](#restart-update-or-stop)

<br />

## Weather and location

Run these commands **in the cloned project folder on your Mac**:

~~~sh
python3 scripts/configure.py --print

python3 scripts/configure.py \
  --city "Seoul" \
  --latitude 37.5665 \
  --longitude 126.9780 \
  --timezone Asia/Seoul

./scripts/stop-macos.sh
./scripts/start-macos.sh
~~~

Use accurate latitude/longitude for your city; the displayed city label by itself does not change weather coordinates.

For another city, replace the name, coordinates, and timezone. The change is stored only in your private <code>config.json</code>.

**Time format:** the Desk UI currently uses a 24-hour clock. Changing the timezone changes the actual time; a 12-hour toggle is not part of the current UI.

<br />

## Calendar

### macOS Calendar

The next event, Today view and meeting reminders use the **Mac Calendar Bridge**. To approve reading events, open System Settings → Privacy & Security → Calendars and allow Old iPad Calendar Bridge. The helper requests access but never creates or modifies events.

### Optional dashboard iCal feed

If you use the original Dashboard's iCal feature, you can set a read-only feed:

~~~sh
python3 scripts/configure.py --calendar-ics "https://YOUR_SECRET_ICS_ADDRESS"
./scripts/stop-macos.sh && ./scripts/start-macos.sh
~~~

This URL is sensitive. It is stored in ignored <code>config.json</code>, not in Git. To remove it:

~~~sh
python3 scripts/configure.py --clear-calendar
./scripts/stop-macos.sh && ./scripts/start-macos.sh
~~~

The Dashboard iCal feed and Mac Calendar Bridge are separate data sources.

<br />

## Light and Dark

On the iPad **Desk** screen, tap the sun/moon control in the upper right. Your choice is saved in the iPad web app's local storage.

![Light](screenshots/01-home-light.png)

![Dark](screenshots/03-home-dark.png)

You do not need to restart the Mac to change themes. If you clear Safari website data, local theme settings reset.

<br />

## Alarm sounds and volume

Tap the **bell** icon on the iPad, then open Alerts.

- Enable **Meeting alerts** and **Sound**.
- Choose **Siren**, **Urgent Chime**, **Triple Beep**, or the softer presets.
- Set **Alert loudness** from 20 to 100%.
- Tap **Enable sound** and **Preview Sound**, then **Test alert**.
- Use **Stop Sound**, **Dismiss**, or **Skip This Event** to control notifications.

![Alerts settings](screenshots/05-alert-settings.png)

The real volume also depends on the iPad's physical media volume. iOS 9 Safari cannot play the iPad's built-in notification sound library or guarantee audio when the screen is locked.

<br />

## Mac and iPad addresses

Your Mac runs on TCP port **8090** by default. An example address is <code>http://192.168.1.20:8090/control/</code>. Your actual IP is printed during setup.

If your Mac's IP changes:

1. Find the new LAN IP using **System Settings → Network**, or run <code>ipconfig getifaddr en0</code> on the Mac.
2. Open <code>config.json</code> in TextEdit or a code editor.
3. Add the new value to the <code>control_hosts</code> array, including <code>:8090</code>.
4. Restart the services with <code>./scripts/stop-macos.sh && ./scripts/start-macos.sh</code>.
5. Open the new address in iPad Safari. Add a new Home Screen icon if the saved address changed.

**Security:** do not forward port 8090 to the internet. Use only a trusted private Wi-Fi.

<br />

## Apps and shortcuts

The **All Apps** page contains 18 fixed app/site destinations. You can search them on the iPad. Local Mac application icons and website favicons are created during setup; if an app is missing, an initial letter appears.

![All Apps](screenshots/02-all-apps-light.png)

- Mac app buttons require that the app is installed on the Mac.
- Web links open in Chrome on the Mac. To change a link, edit the allowlist in <code>server/control.py</code>. Some built-in entries also have a corresponding native helper definition in <code>bridge/main.swift</code>.
- To rename, add or reorder an app, edit the <code>APP_LAYOUT</code> list in <code>web/control/app.js</code> as well as the server's fixed allowlist.
- To change the six pinned home shortcuts, update <code>web/control/index.html</code> and <code>web/control/dayline-light.js</code>.

**Advanced:** editing the launcher code is not yet supported by a settings screen. This fixed allowlist is intentional: arbitrary URLs or shell commands from an iPad should not be accepted by the Mac server.

<br />

## Restart, update or stop

Use the command relevant to what you changed:

~~~sh
# Check setup and connection
./scripts/doctor.sh

# Apply a changed Mac config
./scripts/stop-macos.sh
./scripts/start-macos.sh

# Stop only (do not delete data)
./scripts/stop-macos.sh

# After pulling source changes
git pull
./scripts/setup-macos.sh
./scripts/stop-macos.sh
./scripts/start-macos.sh
~~~

When software updates include the macOS native bridge, macOS may ask you to review Automation or Calendar permissions again. Do not reset those permissions automatically.
