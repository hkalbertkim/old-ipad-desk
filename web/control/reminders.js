/* Meeting reminders for the open MP Remote page. Safari 9 / ES5. */
(function () {
  'use strict';
  var SETTINGS_KEY = 'mp-remote.reminders.settings.v1';
  var RECORDS_KEY = 'mp-remote.reminders.records.v1';
  var settings = { enabled: true, sound: true, tone: 'clearChime', volume: 80 }, records = {};
  var tones = window.MPReminderTones || { clearChime: { label: 'Clear Chime', notes: [
    { frequency: 880, offset: 0, duration: 0.25, gain: 0.12, type: 'sine' },
    { frequency: 660, offset: 0.28, duration: 0.25, gain: 0.12, type: 'sine' }
  ] } };
  var calendar = null, candidates = [], clockOffset = 0, utcOffset = 32400;
  var active = null, queue = [], previousFocus = null, settingsOpen = false;
  var context = null, soundReady = false, ringing = false, previewing = false, audioNodes = [];
  var soundLoop = null, soundEnd = null, soundGeneration = 0, unlockGeneration = 0;
  var AudioContextType = window.AudioContext || window.webkitAudioContext;
  var weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function $(id) { return document.getElementById(id); }
  function number(value) { return typeof value === 'number' && isFinite(value); }
  function validTone(value) { return typeof value === 'string' && /^(softBell|clearChime|gentlePulse|shortBeep|siren|urgentChime|tripleBeep)$/.test(value) && Object.prototype.hasOwnProperty.call(tones, value) ? value : 'clearChime'; }
  function now() { return Date.now() / 1000 + clockOffset; }
  function hidden() { return !!(document.hidden || document.webkitHidden); }
  function text(id, value) { var element = $(id), next = String(value); if (element && element.textContent !== next) element.textContent = next; }
  function attribute(element, name, value) { if (element && element.getAttribute(name) !== value) element.setAttribute(name, value); }
  function hide(id, value) {
    var element = $(id), next = element.className.replace(/\s*hidden\b/g, '') + (value ? ' hidden' : '');
    if (element.className !== next) element.className = next;
    attribute(element, 'aria-hidden', value ? 'true' : 'false');
  }
  function save(key, value) { try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (error) {} }
  function read(key) { try { return JSON.parse(window.localStorage.getItem(key) || 'null'); } catch (error) { return null; } }
  function pad(value) { return value < 10 ? '0' + value : String(value); }
  function timeLabel(event) {
    var date = new Date((event.start + utcOffset) * 1000);
    return weekdays[date.getUTCDay()] + ', ' + months[date.getUTCMonth()] + ' ' + date.getUTCDate() + ' at ' + pad(date.getUTCHours()) + ':' + pad(date.getUTCMinutes());
  }
  function keyFor(event) { return 'event:' + event.id + ':' + event.start; }
  function fresh() {
    if (!calendar || calendar.permission !== 'granted' || !number(calendar.checkedAt)) return false;
    var age = now() - calendar.checkedAt;
    return age >= -10 && age <= 120;
  }
  function validEvent(event) {
    return event && typeof event.id === 'string' && event.id.length > 0 && event.id.length <= 256 && number(event.start) && number(event.end) && event.end > event.start && !event.allDay && !event.cancelled && !event.canceled && event.status !== 'cancelled' && event.status !== 'canceled';
  }
  function recordFor(event) {
    var key = keyFor(event), record = records[key];
    if (!record || typeof record !== 'object') record = records[key] = { start: event.start, done: {}, silenced: false };
    record.start = event.start;
    if (!record.done || typeof record.done !== 'object') record.done = {};
    return record;
  }
  function saveRecords() {
    var keys = [], key, current = now(), i;
    for (key in records) if (Object.prototype.hasOwnProperty.call(records, key)) {
      if (!records[key] || !number(records[key].start) || records[key].start < current - 86400 || records[key].start > current + 8 * 86400) delete records[key];
      else keys.push(key);
    }
    keys.sort(function (a, b) { return records[b].start - records[a].start; });
    for (i = 500; i < keys.length; i++) delete records[keys[i]];
    save(RECORDS_KEY, records);
  }
  function hasCandidate(key) {
    var i; for (i = 0; i < candidates.length; i++) if (keyFor(candidates[i]) === key) return candidates[i];
    return null;
  }
  function soundAvailable() { return soundReady && context && (!context.state || context.state === 'running'); }
  function refreshStatus() {
    var status;
    if (!settings.enabled) status = 'Meeting alerts are off.';
    else if (!calendar || calendar.permission === 'required' || calendar.permission === 'requesting') status = 'Allow Calendar on MP to enable meeting alerts.';
    else if (calendar.permission !== 'granted') status = 'Calendar is unavailable. Meeting alerts are paused.';
    else if (!fresh()) status = 'Waiting for a fresh Calendar update.';
    else status = 'Alerts are on while this page is open.';
    if (settings.sound) {
      if (!AudioContextType) status += ' Sound is unavailable in this browser.';
      else if (!soundAvailable()) status += ' Tap Enable sound once on this page.';
      else status += ' Sound is enabled.';
    } else status += ' Sound is off.';
    text('reminders-status', status);
    $('reminders-enabled').checked = settings.enabled;
    $('reminders-sound').checked = settings.sound;
    if ($('reminders-tone').value !== settings.tone) $('reminders-tone').value = settings.tone;
    if (String($('reminders-volume').value) !== String(settings.volume)) $('reminders-volume').value = String(settings.volume);
    text('reminders-volume-value', settings.volume + '%');

    $('reminders-preview').disabled = !settings.sound || !AudioContextType || !!active;
    $('reminders-enable-sound').disabled = !settings.sound || !AudioContextType;
    text('reminders-enable-sound', soundAvailable() ? 'Sound enabled' : 'Enable sound');
    attribute($('reminders-settings-button'), 'title', status);
  }
  function refreshSoundStatus(message) {
    if (!active) return;
    if (!message) {
      if (!settings.sound) message = 'Sound is off.';
      else if (!AudioContextType) message = 'Sound is unavailable in this browser.';
      else if (!soundAvailable()) message = 'Enable sound in Alerts to hear reminders.';
      else if (ringing) message = 'Reminder sound is playing.';
      else if (active.soundStopped) message = 'Sound stopped.';
      else message = 'Sound is ready.';
    }
    text('meeting-alert-sound', message);
    $('meeting-alert-stop').disabled = !ringing;
    hide('meeting-alert-enable', !settings.sound || soundAvailable() || !AudioContextType || !!active.soundStopped);
    $('meeting-alert-enable').disabled = !settings.sound || !AudioContextType;

  }
  function removeAudioNode(pair) {
    var i = audioNodes.indexOf(pair);
    if (i >= 0) audioNodes.splice(i, 1);
    try { pair.source.disconnect(); } catch (error) {}
    if (pair.gain) { try { pair.gain.disconnect(); } catch (error) {} }
  }
  function stopAudio(previewMessage) {
    soundGeneration++;
    if (soundLoop !== null) { clearInterval(soundLoop); soundLoop = null; }
    if (soundEnd !== null) { clearTimeout(soundEnd); soundEnd = null; }
    var nodes = audioNodes.slice(), i;
    audioNodes = [];
    for (i = 0; i < nodes.length; i++) {
      nodes[i].source.onended = null;
      try { nodes[i].source.stop(0); } catch (error) {}
      try { nodes[i].source.disconnect(); } catch (error) {}
      if (nodes[i].gain) { try { nodes[i].gain.disconnect(); } catch (error) {} }
    }
    ringing = false;
    if (previewing) { previewing = false; text('reminders-tone-status', previewMessage || 'Preview stopped.'); }
  }
  function soundStateChanged() {
    if (context && context.state && context.state !== 'running' && soundReady) {
      soundReady = false; stopAudio(); refreshStatus(); refreshSoundStatus();
    }
  }
  /* This function is called only by explicit sound buttons. */
  function unlockSound(callback) {
    var generation = ++unlockGeneration, result;
    if (!AudioContextType || !settings.sound) { callback(false); return; }
    try {
      if (!context || context.state === 'closed') {
        context = new AudioContextType();
        if (context.addEventListener) context.addEventListener('statechange', soundStateChanged);
        else context.onstatechange = soundStateChanged;
      }
      var source = context.createBufferSource(), pair = { source: source, gain: null };
      source.buffer = context.createBuffer(1, 1, 22050);
      source.connect(context.destination); audioNodes.push(pair);
      source.onended = function () { removeAudioNode(pair); };
      source.start(0);
      if (context.resume) result = context.resume();
    } catch (error) { soundReady = false; refreshStatus(); refreshSoundStatus(); callback(false); return; }
    function finish() {
      if (generation !== unlockGeneration) return;
      soundReady = !context.state || context.state === 'running';
      refreshStatus(); refreshSoundStatus(); callback(soundReady);
    }
    if (result && typeof result.then === 'function') result.then(finish, function () {
      if (generation !== unlockGeneration) return;
      soundReady = false; refreshStatus(); refreshSoundStatus(); callback(false);
    });
    else finish();
  }
  function playTone() {
    if (hidden() || !settings.sound || !soundAvailable()) return 0;
    var start = context.currentTime, notes = tones[settings.tone].notes, duration = 0, i;
    try {
      for (i = 0; i < notes.length; i++) {
        var note = notes[i];
        var oscillator = context.createOscillator();
        var gain = context.createGain ? context.createGain() : context.createGainNode();
        var at = start + note.offset, pair = { source: oscillator, gain: gain };
        oscillator.type = note.type; oscillator.frequency.setValueAtTime(note.frequency, at);
        if (number(note.endFrequency) && note.endFrequency > 0) oscillator.frequency.linearRampToValueAtTime(note.endFrequency, at + note.duration - 0.015);
        var level = Math.min(0.32, note.gain * 1.6 * settings.volume / 80);
        gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(level, at + Math.min(0.02, note.duration * 0.1));
        gain.gain.setValueAtTime(level, at + note.duration * 0.6); gain.gain.linearRampToValueAtTime(0, at + note.duration - 0.01);
        oscillator.connect(gain); gain.connect(context.destination); audioNodes.push(pair);
        (function (node) { node.source.onended = function () { removeAudioNode(node); }; }(pair));
        oscillator.start(at); oscillator.stop(at + note.duration);
        duration = Math.max(duration, note.offset + note.duration);
      }
    } catch (error) {
      soundReady = false; stopAudio(); refreshStatus(); refreshSoundStatus('Sound could not start. Tap Enable sound in Alerts.');
      text('reminders-tone-status', 'Sound could not start. Tap Enable sound and try again.'); return 0;
    }
    return duration;
  }
  function chime() {
    if (!active || hidden() || !settings.sound || !soundAvailable()) { stopAudio(); refreshSoundStatus(); return; }
    playTone();
  }
  function startSound() {
    stopAudio();
    if (!active || active.soundStopped || !settings.sound || !soundAvailable() || hidden()) { refreshSoundStatus(); return; }
    ringing = true; chime();
    if (!ringing) return;
    var generation = soundGeneration;
    soundLoop = setInterval(function () { if (generation === soundGeneration) chime(); }, 4000);
    soundEnd = setTimeout(function () {
      if (generation !== soundGeneration) return;
      stopAudio(); if (active) active.soundStopped = true;
      refreshSoundStatus('Sound stopped after one minute.');
    }, 60000);
    refreshSoundStatus();
  }
  function focus(element) { if (element && element.focus) { try { element.focus(); } catch (error) {} } }
  function closeSettings(restore) {
    if (!settingsOpen) return;
    settingsOpen = false; hide('reminders-settings', true);
    attribute($('reminders-settings-button'), 'aria-expanded', 'false');
    if (restore) focus($('reminders-settings-button'));
  }
  function present(item, deferSound) {
    var wasOpen = !!active;
    if (!wasOpen) previousFocus = document.activeElement;
    closeSettings(false); stopAudio(); active = item; active.soundStopped = false;
    text('meeting-alert-heading', item.test ? 'Test alert' : 'Starts in ' + (item.threshold / 60) + ' minutes');
    text('meeting-alert-title', item.event.title || 'Untitled event');
    attribute($('meeting-alert-title'), 'title', item.event.title || 'Untitled event');
    text('meeting-alert-time', item.test ? 'This is a test. Your Calendar is unchanged.' : timeLabel(item.event));
    $('meeting-alert-silence').disabled = !!item.test;
    hide('meeting-alert', false);
    if (!deferSound) startSound(); else refreshSoundStatus();
    if (!wasOpen) focus(ringing ? $('meeting-alert-stop') : $('meeting-alert-dismiss'));
  }
  function eligible(item) {
    var current = now(), late = current - (item.event.start - item.threshold);
    return settings.enabled && fresh() && !hidden() && hasCandidate(item.key) && item.event.start > current && late >= 0 && late <= 60 && !recordFor(item.event).silenced;
  }
  function showNext() {
    if (active) return;
    while (queue.length) {
      var item = queue.shift();
      if (eligible(item)) { present(item, false); return; }
    }
  }
  function dismiss(restore) {
    if (!active) return;
    stopAudio(); active = null; hide('meeting-alert', true);
    if (restore) focus(previousFocus && document.documentElement.contains(previousFocus) ? previousFocus : $('reminders-settings-button'));
    previousFocus = null; showNext();
  }
  function enqueue(item) {
    var i;
    if (active && !active.test && active.key === item.key) { present(item, false); return; }
    for (i = 0; i < queue.length; i++) if (queue[i].key === item.key) { queue[i] = item; return; }
    queue.push(item); showNext();
  }
  function tick() {
    refreshStatus();
    if (hidden()) { if (ringing) { stopAudio(); refreshSoundStatus('Sound paused while this page is hidden.'); } return; }
    if (!settings.enabled || !fresh()) {
      queue = []; if (active && !active.test) dismiss(true);
      return;
    }
    var current = now(), i, j, event, record, elapsed, key, changed = false, due = [], thresholds = [600, 300];
    if (active && !active.test && (active.event.start <= current || !hasCandidate(active.key))) dismiss(true);
    for (i = 0; i < candidates.length; i++) {
      event = candidates[i];
      if (event.start <= current) continue;
      for (j = 0; j < thresholds.length; j++) {
        elapsed = current - (event.start - thresholds[j]);
        if (elapsed < 0) continue;
        record = recordFor(event); key = String(thresholds[j]);
        if (record.done[key]) continue;
        record.done[key] = true; changed = true;
        if (!record.silenced && elapsed <= 60) due.push({ event: event, key: keyFor(event), threshold: thresholds[j], test: false });
      }
    }
    /* Save before display so a reload cannot repeat a delivered threshold. */
    if (changed) saveRecords();
    for (i = 0; i < due.length; i++) enqueue(due[i]);
    showNext();
  }
  function setClock(serverNow, offset) {
    if (number(serverNow)) clockOffset = serverNow - Date.now() / 1000;
    if (number(offset) && Math.abs(offset) <= 86400) utcOffset = offset;
  }
  function setCalendar(value, serverNow, offset) {
    setClock(serverNow, offset); calendar = value || null; candidates = [];
    var list = calendar && calendar.upcomingEvents, seen = {}, i, event, key;
    if (calendar && calendar.permission === 'granted' && Object.prototype.toString.call(list) === '[object Array]') {
      for (i = 0; i < list.length && candidates.length < 32; i++) {
        event = list[i];
        if (!validEvent(event) || event.start <= now()) continue;
        key = keyFor(event); if (seen[key]) continue; seen[key] = true;
        candidates.push({ id: event.id, title: typeof event.title === 'string' ? event.title : 'Untitled event', start: event.start, end: event.end, allDay: false });
      }
      candidates.sort(function (a, b) { return a.start - b.start || a.end - b.end; });
    }
    queue = queue.filter(function (item) { return !!hasCandidate(item.key); });
    if (active && !active.test) {
      event = hasCandidate(active.key);
      if (!event) dismiss(true);
      else { active.event = event; text('meeting-alert-title', event.title); attribute($('meeting-alert-title'), 'title', event.title); text('meeting-alert-time', timeLabel(event)); }
    }
    tick();
  }

  var storedSettings = read(SETTINGS_KEY), storedRecords = read(RECORDS_KEY);
  if (storedSettings && typeof storedSettings === 'object') {
    if (typeof storedSettings.enabled === 'boolean') settings.enabled = storedSettings.enabled;
    if (typeof storedSettings.sound === 'boolean') settings.sound = storedSettings.sound;
    settings.tone = validTone(storedSettings.tone);
    if (number(storedSettings.volume)) settings.volume = Math.max(20, Math.min(100, Math.round(storedSettings.volume / 10) * 10));

  }
  if (storedRecords && typeof storedRecords === 'object' && Object.prototype.toString.call(storedRecords) !== '[object Array]') records = storedRecords;
  window.MPReminders = { setClock: setClock, setCalendar: setCalendar };

  $('reminders-settings-button').addEventListener('click', function () {
    if (settingsOpen) { closeSettings(true); return; }
    settingsOpen = true; hide('reminders-settings', false); attribute(this, 'aria-expanded', 'true');
    refreshStatus(); focus($('reminders-settings-close'));
  });
  $('reminders-settings-close').addEventListener('click', function () { closeSettings(true); });
  $('reminders-enabled').addEventListener('change', function () {
    settings.enabled = !!this.checked; save(SETTINGS_KEY, settings);
    if (!settings.enabled) { queue = []; if (active) dismiss(false); stopAudio(); }
    tick();
  });
  $('reminders-sound').addEventListener('change', function () {
    settings.sound = !!this.checked; save(SETTINGS_KEY, settings);
    if (!settings.sound) { unlockGeneration++; stopAudio(); }
    refreshStatus(); refreshSoundStatus();
  });
  $('reminders-enable-sound').addEventListener('click', function () { unlockSound(function () {}); });
  $('reminders-volume').addEventListener('input', function () {
    settings.volume = Math.max(20, Math.min(100, Math.round(Number(this.value) / 10) * 10));
    text('reminders-volume-value', settings.volume + '%');
  });
  $('reminders-volume').addEventListener('change', function () {
    settings.volume = Math.max(20, Math.min(100, Math.round(Number(this.value) / 10) * 10));
    save(SETTINGS_KEY, settings); refreshStatus();
  });
  $('meeting-alert-enable').addEventListener('click', function () {
    if (!active || !settings.sound || !AudioContextType) return;
    unlockSound(function (ready) {
      if (ready && active && !active.soundStopped) startSound();
      else if (!ready) refreshSoundStatus('iPad sound is still blocked. Check media volume and tap Enable Sound again.');
    });
  });
  /* iOS 9 requires an actual user gesture to unlock Web Audio. Silently prime
     it on the first deliberate interaction, so alarms can play later. */
  var attemptedGestureUnlock = false;
  function firstGestureUnlock() {
    if (attemptedGestureUnlock || !settings.enabled || !settings.sound || soundAvailable() || active) return;
    attemptedGestureUnlock = true;
    unlockSound(function(ready) {
      if (!ready) attemptedGestureUnlock = false;
    });
  }
  document.addEventListener('touchstart', firstGestureUnlock, false);
  document.addEventListener('click', firstGestureUnlock, false);

  $('reminders-tone').addEventListener('change', function () {
    settings.tone = validTone(this.value); save(SETTINGS_KEY, settings);
    if (previewing) stopAudio();
    text('reminders-tone-status', ''); refreshStatus();
  });
  $('reminders-preview').addEventListener('click', function () {
    if (active) return;
    stopAudio(); text('reminders-tone-status', '');
    var generation = soundGeneration;
    unlockSound(function (ready) {
      if (generation !== soundGeneration || active) return;
      if (!ready) { text('reminders-tone-status', 'Sound could not start. Tap Enable sound and try again.'); return; }
      var duration = playTone();
      if (!duration) { text('reminders-tone-status', 'Sound could not start. Keep this page open and try again.'); return; }
      previewing = true; text('reminders-tone-status', 'Previewing ' + tones[settings.tone].label + '.');
      soundEnd = setTimeout(function () { if (generation === soundGeneration) stopAudio('Preview finished.'); }, Math.ceil(duration * 1000) + 30);
    });
  });
  $('reminders-test').addEventListener('click', function () {
    var item = { event: { id: 'test', title: 'Your next meeting', start: now() + 600, end: now() + 2400 }, key: 'test', threshold: 600, test: true };
    present(item, true);
    if (settings.sound) unlockSound(function () { if (active === item) { startSound(); if (ringing) focus($('meeting-alert-stop')); } });
    else refreshSoundStatus();
  });
  $('meeting-alert-stop').addEventListener('click', function () {
    if (!active) return;
    active.soundStopped = true; stopAudio(); refreshSoundStatus(); focus($('meeting-alert-dismiss'));
  });
  $('meeting-alert-dismiss').addEventListener('click', function () { dismiss(true); });
  $('meeting-alert-silence').addEventListener('click', function () {
    if (!active || active.test) return;
    var key = active.key; recordFor(active.event).silenced = true; saveRecords();
    queue = queue.filter(function (item) { return item.key !== key; }); dismiss(true);
  });
  document.addEventListener('keydown', function (event) {
    if (!active && !settingsOpen) return;
    if (event.keyCode === 27) {
      event.preventDefault(); event.stopPropagation();
      if (active) dismiss(true); else closeSettings(true);
    } else if (event.keyCode === 9) {
      var ids = active ? ['meeting-alert-stop', 'meeting-alert-dismiss', 'meeting-alert-silence'] : ['reminders-settings-close', 'reminders-enabled', 'reminders-sound', 'reminders-tone', 'reminders-preview', 'reminders-enable-sound', 'reminders-test'];
      var focusable = [], i;
      for (i = 0; i < ids.length; i++) if (!$(ids[i]).disabled) focusable.push($(ids[i]));
      var first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || focusable.indexOf(document.activeElement) < 0)) { event.preventDefault(); focus(last); }
      else if (!event.shiftKey && (document.activeElement === last || focusable.indexOf(document.activeElement) < 0)) { event.preventDefault(); focus(first); }
    }
  }, true);
  function visibilityChanged() {
    if (hidden()) { stopAudio(); refreshSoundStatus('Sound paused while this page is hidden.'); }
    else tick();
  }
  document.addEventListener('visibilitychange', visibilityChanged);
  document.addEventListener('webkitvisibilitychange', visibilityChanged);
  window.addEventListener('pageshow', visibilityChanged);
  refreshStatus(); setInterval(tick, 10000);
}());
