# Meeting alert audio QC — 2026-12-05 KST

## Reported failure
The iPad mini 1 (iOS 9 Safari) displayed the 10/5-minute reminder popup but made no sound. The existing `reminders.js` blocks `playTone()` unless the Web Audio context has been unlocked by a user gesture, but the dialog could open before that. The exact iPad speaker/volume status was not remotely observed.

## Changes made
- Kept existing Soft Bell, Clear Chime, Gentle Pulse and Short Beep.
- Added three original synthesized tones: Siren (sweeping frequency), Urgent Chime, Triple Beep.
- Added saved alert loudness slider 20%–100%, default 80%. The actual amplitude is capped at gain 0.32 per oscillator to avoid software clipping. Physical loudness still depends on iPad media volume.
- On the first touch/click while the page is open, attempt to unlock AudioContext silently in the real user gesture.
- When a reminder fires while sound is not unlocked, show an actionable Enable Sound button in the reminder popup.
- Preserved Stop Sound, Dismiss and Skip This Event, the one-minute stop, and the 10/5-minute reminder thresholds. No calendar event or iPad system notification configuration is modified.
- iOS 9 Safari does not expose a general list of native iPad system notification sounds to web pages. No native Web Push capability on iOS 9.

## Verification on MP Chrome
- `node --check` passed for reminders.js and reminder-tones.js.
- All 7 tone options rendered in Alerts.
- Selected Siren and triggered Preview Sound; status changed to Preview finished.
- Test alert displayed 'Reminder sound is playing'. Stop Sound changed status to 'Sound stopped'; Dismiss closed popup.
- Loudness input changed to 100%, was persisted as a setting, and was restored to 80% for the browser test profile.
- Existing MP Remote continued to return HTTP 200.

## Device acceptance still needed
- On physical iPad mini 1: open MP Remote, tap Alerts > Enable sound, choose Siren or Urgent Chime, set loudness 80–100%, check iPad side volume and mute switch, tap Preview Sound then Test alert, and verify Stop Sound and Dismiss.
- Safari audio may be suspended when the device is locked or the page is backgrounded. Visible popup alone does not prove audio playback.

Sources:
- https://webkit.org/blog/6784/new-video-policies-for-ios/
- https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API/Best_practices
