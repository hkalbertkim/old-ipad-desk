# Security and privacy

**Old iPad Desk is a local-network utility, not an internet-facing web service.** It uses plain HTTP because iOS 9 Safari has outdated TLS support. Plain HTTP has no encryption on the LAN.

## Intended setup

- Use a trusted private home/office LAN. Do **not** forward TCP 8090 through your router or expose it through public tunnels.
- Do not connect an old iPad running obsolete iOS to sensitive or untrusted networks.
- The Mac controls music, launches a fixed allowlist of apps/websites, and reads Calendar events. Do not run the server under a privileged account.
- Native Mac permissions should only be granted after you verify you installed this source.
- Passwords, tokens, and live calendar/music files must not be committed.

## Private local files

| File/folder | Contents | Git status |
|---|---|---|
| config.json | local token, LAN hosts, optional secret ICS URL | ignored |
| control-auth.json | web remote pairing/authorization tokens | ignored |
| control-ipc/ | Music library metadata, queued requests, temporary album art | ignored |
| calendar-ipc/ | Calendar permission and current event metadata | ignored |
| logs/ | operational logs | ignored |
| .local-apps/ | locally compiled, ad hoc signed Mac bridges | ignored |

Setup generates <code>config.json</code> with permissions 0600 and private IPC directories with 0700. Browser controls require a session token and only the configured hostname/port is accepted.

## Local app control

The launcher maps a fixed client ID to an explicit target in the Mac server/bridge. The iPad cannot send arbitrary shell commands or arbitrary website URLs to be opened on the Mac. Users may customize this allowlist by editing the Mac source. Do not remove this validation for convenience.

## Website icons and licenses

App icons are extracted from locally installed applications or retrieved when setup runs. Third-party app artwork is not redistributed in this repository. Icons remain the property of their respective holders.

## Report a vulnerability

If you think you found an issue, do not post secrets or exploit instructions in a public GitHub issue. Contact the maintainer through a private channel listed on the repository profile or use GitHub's private vulnerability reporting option if enabled.

## Known limitations

- The web server uses HTTP on a local LAN; network observers may be able to see data.
- The old iPad's browser is out of support and may have unpatched security vulnerabilities.
- Web Audio is not a reliable alarm when iOS 9 locks or suspends Safari.
- No security review or penetration test certification has been completed.
