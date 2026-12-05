/* Original synthesized tones. Seconds / hertz / linear gain.
   Each note uses a linear envelope: 0 at offset; gain at offset +
   min(0.02, duration * 0.1); hold until duration * 0.6; 0 at duration - 0.01.
   The oscillator stops at offset + duration. */
window.MPReminderTones = {
  "softBell": {
    "label": "Soft Bell",
    "notes": [
      {"frequency": 659.25, "offset": 0, "duration": 0.65, "gain": 0.07, "type": "sine"},
      {"frequency": 1318.5, "offset": 0, "duration": 0.38, "gain": 0.018, "type": "sine"},
      {"frequency": 987.77, "offset": 0.18, "duration": 0.58, "gain": 0.045, "type": "sine"}
    ]
  },
  "clearChime": {
    "label": "Clear Chime",
    "notes": [
      {"frequency": 880, "offset": 0, "duration": 0.25, "gain": 0.12, "type": "sine"},
      {"frequency": 660, "offset": 0.28, "duration": 0.25, "gain": 0.12, "type": "sine"}
    ]
  },
  "gentlePulse": {
    "label": "Gentle Pulse",
    "notes": [
      {"frequency": 330, "offset": 0, "duration": 0.28, "gain": 0.1, "type": "sine"},
      {"frequency": 330, "offset": 0.42, "duration": 0.28, "gain": 0.1, "type": "sine"}
    ]
  },
  "shortBeep": {
    "label": "Short Beep",
    "notes": [
      {"frequency": 1046.5, "offset": 0, "duration": 0.11, "gain": 0.09, "type": "sine"},
      {"frequency": 1046.5, "offset": 0.2, "duration": 0.11, "gain": 0.09, "type": "sine"}
    ]
  }  ,
  "siren": {
    "label": "Siren (strong)",
    "notes": [
      {"frequency": 520, "endFrequency": 890, "offset": 0, "duration": 0.58, "gain": 0.21, "type": "sawtooth"},
      {"frequency": 890, "endFrequency": 520, "offset": 0.59, "duration": 0.58, "gain": 0.21, "type": "sawtooth"},
      {"frequency": 520, "endFrequency": 890, "offset": 1.18, "duration": 0.53, "gain": 0.21, "type": "sawtooth"}
    ]
  },
  "urgentChime": {
    "label": "Urgent Chime",
    "notes": [
      {"frequency": 880, "offset": 0, "duration": 0.34, "gain": 0.25, "type": "triangle"},
      {"frequency": 1174.66, "offset": 0.39, "duration": 0.33, "gain": 0.24, "type": "triangle"},
      {"frequency": 880, "offset": 0.79, "duration": 0.42, "gain": 0.25, "type": "triangle"}
    ]
  },
  "tripleBeep": {
    "label": "Triple Beep",
    "notes": [
      {"frequency": 1050, "offset": 0, "duration": 0.22, "gain": 0.22, "type": "square"},
      {"frequency": 1050, "offset": 0.33, "duration": 0.22, "gain": 0.22, "type": "square"},
      {"frequency": 1050, "offset": 0.66, "duration": 0.3, "gain": 0.22, "type": "square"}
    ]
  }
};
