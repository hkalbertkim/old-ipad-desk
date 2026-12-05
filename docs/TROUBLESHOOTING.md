# Troubleshooting Old iPad Desk

Start with:

~~~sh
./scripts/doctor.sh
~~~

This prints local service status and the URL to open on your iPad.

## iPad cannot open the page

1. Verify the Mac and iPad are connected to the same trusted network.
2. On the Mac, open the URL printed by <code>./scripts/doctor.sh</code>.
3. If the Mac works but iPad does not, check the macOS firewall and the Wi-Fi router's client-isolation setting.
4. If your Mac's address changed, see [Change the address](CUSTOMIZE.md#mac-and-ipad-addresses).
5. Do not use HTTPS for the private local address unless you deliberately configured an HTTPS reverse proxy and know your iOS device trusts its certificates.

## Old iPad Safari shows tabs or address bar

Use **Safari Share → Add to Home Screen**, then launch the new Home Screen icon. The navigation is from older iOS 9 Safari, not the modern “Open as Web App” option.

## Music library is empty or permission was denied

1. Open Music on your Mac and confirm Music actually works there.
2. In macOS **System Settings → Privacy & Security → Automation**, allow Old iPad Music Bridge to control Music.
3. Tap the Music Library refresh button on the iPad if the catalog is stale.
4. If playlists are still missing, some Apple Music playlists may have no locally readable tracks or require the Music app to finish syncing.

## Album cover is missing or half visible

Current Remote converts current track cover art on the Mac to a square 220×220 JPEG and displays it as a CSS background. A track may have no readable art, in which case the fallback note icon is shown.

- Reload the Home Screen web app.
- Verify that current Music on Mac has artwork.
- In iOS 9 Safari, avoid zooming the page. If necessary remove and re-add the Home Screen web clip.
- If Chrome shows artwork but Safari does not, attach the full screenshot and device iOS version to an issue.

## Meeting reminder appears without sound

On the iPad:

1. Open the bell (**Alerts**).
2. Turn **Meeting alerts** and **Sound** on.
3. Select **Siren** or **Urgent Chime**.
4. Raise the physical iPad media volume.
5. Tap **Enable sound**, then **Preview Sound**, then **Test alert**.
6. Check the popup's **Stop Sound** and **Dismiss** controls.

iOS 9 Safari often requires a real tap to unlock Web Audio. Audio is not guaranteed while the screen is locked or Safari is suspended. The page cannot play the iPad system sound library.

## Calendar says unavailable

Check that **Old iPad Calendar Bridge** has Calendar access in macOS Privacy & Security settings. After app rebuilds macOS can request permission again. Approve only the access you intend to grant.

## App buttons do not work

The Mac target app must be installed. Website shortcuts require Chrome installed on the Mac. The page uses a fixed allowlist; arbitrary URLs are rejected.

## Update or remove

~~~sh
git pull
./scripts/setup-macos.sh
./scripts/stop-macos.sh
./scripts/start-macos.sh
~~~

To stop only:

~~~sh
./scripts/stop-macos.sh
~~~

The project keeps private settings until you remove its folder. Do not paste <code>config.json</code>, bearer tokens, private ICS URLs or IPC files into public issues.
