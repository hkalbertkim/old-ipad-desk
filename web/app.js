/* MP desk panel. Plain ES5 for iPad mini 1 / Safari 9.3.5. */
(function () {
  'use strict';
  var POLL_MS = 15000, FRESH_SECONDS = 45, RELOAD_MS = 6 * 3600000;
  var NOTE_KEY = 'mp-panel.note.v2', TIMER_KEY = 'mp-panel.timer.v2';
  var state = null, lastApiAt = 0, clockOffset = 0, utcOffset = 32400, bootAt = Date.now();
  var inFlight = false, lastPollError = '', noteDirty = false, noteSaveTimer = null, timerSaved = true;
  var bootLogged = false, errorCount = 0, lastFresh = null;
  var timer = { duration: 1500, remaining: 1500, running: false, deadline: 0, finished: false };
  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function $(id) { return document.getElementById(id); }
  function number(v) { return typeof v === 'number' && isFinite(v); }
  function pad(v) { return v < 10 ? '0' + v : '' + v; }
  function text(id, value) { var e = $(id), s = String(value); if (e.textContent !== s) e.textContent = s; }
  function className(id, value) { var e = $(id); if (e.className !== value) e.className = value; }
  function nowSec() { return Date.now() / 1000 + clockOffset; }
  function localDate(sec) { return new Date((sec + utcOffset) * 1000); }
  function hhmm(sec) { var d = localDate(sec); return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()); }
  function percent(v) { return number(v) ? Math.max(0, Math.min(100, v)) : null; }
  function fixed(v, digits) { return number(v) ? v.toFixed(digits) : '—'; }
  function meter(id, v) { var p = percent(v); $(id).style.width = p === null ? '0%' : p + '%'; }
  function bytes(v, perSecond) {
    if (!number(v) || v < 0) return { value: '—', unit: perSecond ? 'KB/s' : 'GB' };
    var units = perSecond ? ['B/s', 'KB/s', 'MB/s', 'GB/s'] : ['B', 'KB', 'MB', 'GB', 'TB'];
    var i = 0;
    while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
    return { value: v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1), unit: units[i] };
  }
  function getMP() {
    var list = state && state.servers, i;
    if (!list) return null;
    for (i = 0; i < list.length; i++) if (list[i].id === 'mp') return list[i];
    return null;
  }
  function isFresh(s) {
    if (!s || !s.online || !number(s.collectedAt) || !lastApiAt) return false;
    var age = nowSec() - s.collectedAt;
    return age >= -10 && age <= FRESH_SECONDS && Date.now() - lastApiAt <= FRESH_SECONDS * 1000;
  }
  function log(msg) {
    if (errorCount++ >= 8) return;
    try {
      var x = new XMLHttpRequest();
      x.open('POST', '/api/clientlog', true);
      x.setRequestHeader('Content-Type', 'application/json');
      x.send(JSON.stringify({ v: 'mp-panel-v2', msg: String(msg).slice(0, 350), ua: navigator.userAgent }));
    } catch (e) {}
  }
  window.onerror = function (msg, url, line) { log('ERROR ' + msg + ' @' + line); };
  function updateClock() {
    var d = localDate(nowSec());
    text('clock', pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()));
    text('seconds', pad(d.getUTCSeconds()));
    text('date', DAYS[d.getUTCDay()] + ', ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate() + ' · Seoul');
  }
  function weatherCode(code, day) {
    var bright = day !== 0;
    if (code === 0) return { icon: bright ? 'sun' : 'moon', label: bright ? 'Clear' : 'Clear night' };
    if (code === 1) return { icon: bright ? 'sun' : 'moon', label: 'Mostly clear' };
    if (code === 2) return { icon: bright ? 'cloud-sun' : 'cloud-moon', label: 'Partly cloudy' };
    if (code === 3) return { icon: 'cloud', label: 'Overcast' };
    if (code === 45 || code === 48) return { icon: 'cloud-fog', label: 'Fog' };
    if (code >= 51 && code <= 57) return { icon: 'cloud-rain', label: 'Drizzle' };
    if (code >= 61 && code <= 67) return { icon: 'cloud-rain', label: code >= 65 ? 'Heavy rain' : 'Rain' };
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { icon: 'cloud-snow', label: 'Snow' };
    if (code >= 80 && code <= 82) return { icon: 'cloud-rain', label: 'Showers' };
    if (code >= 95) return { icon: 'cloud-lightning', label: 'Thunderstorm' };
    return { icon: 'cloud', label: 'Weather' };
  }
  function renderWeather() {
    var w = state && state.weather, c = w && w.current;
    if (!c || !number(c.temp)) {
      text('weather-temp', '—');
      text('weather-title', 'Checking weather');
      text('weather-detail', state && state.weatherError ? 'Retrying forecast' : 'Please wait');
      return;
    }
    var kind = weatherCode(c.code, c.day);
    $('weather-icon').innerHTML = '<svg class="ic" aria-hidden="true"><use xlink:href="#i-' + kind.icon + '"></use></svg>';
    $('weather-temp').innerHTML = Math.round(c.temp) + '<small>°</small>';
    text('weather-title', kind.label);
    text('weather-detail', 'Feels ' + fixed(c.feels, 0) + '° · Wind ' + fixed(c.wind, 1) + 'm/s');
    var place = w.place === 'Seoul' ? 'Seoul' : (w.place || 'Current location');
    var parts = [place], hours = w.hourly || [], count = 0, n = nowSec(), i;
    for (i = 0; i < hours.length; i++) {
      var h = hours[i];
      if (h.t < n + 1800 || !number(h.temp)) continue;
      if (count === 0 || localDate(h.t).getUTCHours() % 3 === 0) {
        parts.push(hhmm(h.t) + ' ' + Math.round(h.temp) + '°');
        count++;
        if (count === 3) break;
      }
    }
    if (number(w.updated) && n - w.updated > 1800) parts.push('Last forecast');
    text('weather-next', parts.join('  ·  '));
  }
  function uptimeString(sec) {
    if (!number(sec)) return 'Checking uptime';
    var d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
    return 'Uptime ' + (d ? d + 'd ' : '') + (h || d ? h + 'h ' : '') + m + 'm';
  }
  function renderStatus() {
    var s = getMP(), fresh = isFresh(s), con = $('connection');
    className('connection', 'connection ' + (lastPollError ? 'offline' : fresh ? '' : (lastApiAt ? 'offline' : 'waiting')));
    text('connection-text', lastPollError ? 'Reconnecting' : fresh ? 'MP connected' : (lastApiAt ? 'Checking connection' : 'Connecting'));
    if (s && number(s.collectedAt)) text('collection-time', 'Last sample ' + hhmm(s.collectedAt));
    else text('collection-time', 'Waiting for live data');
    text('footer-status', lastPollError ? 'Request failed · Retrying' : fresh ? 'Updates every 15 seconds' : 'Waiting for a new sample');
    text('uptime', fresh ? uptimeString(s.uptime) : 'Stale readings are hidden');
    if (lastFresh !== fresh) {
      lastFresh = fresh;
      renderMetrics();
    }
  }
  function renderMetrics() {
    var s = getMP(), fresh = isFresh(s);
    $('metrics').className = 'metrics' + (fresh ? '' : ' is-stale');
    if (!fresh) s = {};
    text('cpu-value', fixed(s.cpu, 0)); meter('cpu-meter', s.cpu);
    text('cpu-detail', number(s.cores) ? s.cores + ' cores · ' + fixed(s.cpu, 1) + '% used' : 'Waiting for CPU data');
    text('memory-value', number(s.memUsed) ? (s.memUsed / 1073741824).toFixed(1) : '—');
    meter('memory-meter', s.mem);
    text('memory-detail', number(s.memTotal) ? Math.round(s.memTotal / 1073741824) + 'GB total · ' + fixed(s.mem, 1) + '% used' : 'Waiting for memory data');
    var disk = bytes(s.diskFree, false), total = bytes(s.diskTotal, false);
    text('disk-value', disk.value); text('disk-unit', disk.unit); meter('disk-meter', s.disk);
    text('disk-detail', number(s.diskTotal) ? total.value + total.unit + ' total · ' + fixed(s.disk, 0) + '% used' : 'Waiting for storage data');
    var rx = bytes(s.netRxBps, true), tx = bytes(s.netTxBps, true);
    text('rx-value', rx.value); text('rx-unit', rx.unit); text('tx-value', tx.value); text('tx-unit', tx.unit);
    text('battery-value', fixed(s.batteryPercent, 0)); meter('battery-meter', s.batteryPercent);
    text('battery-detail', s.powerPlugged === true ? 'Power connected' : s.powerPlugged === false ? 'On battery' : 'Power status unavailable');
  }
  function validHistory() {
    var s = getMP(), raw = s && s.history, out = [], i, n = nowSec();
    if (!raw || Object.prototype.toString.call(raw) !== '[object Array]') return out;
    for (i = Math.max(0, raw.length - 40); i < raw.length; i++) {
      if (raw[i] && number(raw[i].t) && raw[i].t >= n - 600 && raw[i].t <= n + 10) out.push(raw[i]);
    }
    return out;
  }
  function chart(id, rows, fields, colors, maxY, network) {
    var canvas = $(id), wrap = canvas.parentNode, w = Math.max(1, wrap.clientWidth), h = Math.max(1, wrap.clientHeight);
    var ratio = Math.min(2, window.devicePixelRatio || 1), ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio);
    ctx.scale(ratio, ratio);
    var left = 31, right = 5, top = 6, bottom = 22, width = w - left - right, height = Math.max(20, h - top - bottom);
    var end = nowSec(), start = end - 600, axis, i, j;
    ctx.font = '10px -apple-system, "Helvetica Neue", Arial, sans-serif';
    ctx.textBaseline = 'middle'; ctx.lineWidth = 1;
    for (i = 0; i < 3; i++) {
      var y = top + i * height / 2, val = maxY * (1 - i / 2);
      ctx.strokeStyle = '#253043'; ctx.beginPath(); ctx.moveTo(left, y + .5); ctx.lineTo(w - right, y + .5); ctx.stroke();
      ctx.fillStyle = '#5d7591'; ctx.textAlign = 'right';
      axis = network ? (val >= 1000000 ? (val / 1000000).toFixed(0) + 'M' : val >= 1000 ? (val / 1000).toFixed(0) + 'K' : val.toFixed(0)) : val.toFixed(0);
      ctx.fillText(axis, left - 7, y);
    }
    ctx.fillStyle = '#5d7591';
    for (i = 0; i < 3; i++) {
      ctx.textAlign = i === 0 ? 'left' : i === 2 ? 'right' : 'center';
      ctx.fillText(hhmm(start + i * 300), left + i * width / 2, h - 6);
    }
    for (j = 0; j < fields.length; j++) {
      var prev = null;
      ctx.strokeStyle = colors[j]; ctx.fillStyle = colors[j]; ctx.lineWidth = 2;
      ctx.beginPath();
      for (i = 0; i < rows.length; i++) {
        var row = rows[i], v = row[fields[j]];
        if (!number(v) || row.t < start) { prev = null; continue; }
        var x = left + (row.t - start) / 600 * width;
        var py = top + (1 - Math.min(maxY, Math.max(0, v)) / maxY) * height;
        if (!prev || row.t - prev.t > 30) ctx.moveTo(x, py);
        else ctx.lineTo(x, py);
        prev = row;
      }
      ctx.stroke();
      for (i = 0; i < rows.length; i++) {
        var point = rows[i], value = point[fields[j]];
        if (!number(value) || point.t < start) continue;
        var px = left + (point.t - start) / 600 * width;
        var pyy = top + (1 - Math.min(maxY, Math.max(0, value)) / maxY) * height;
        ctx.beginPath(); ctx.arc(px, pyy, rows.length < 3 ? 2.5 : 1.4, 0, Math.PI * 2); ctx.fill();
      }
    }
  }
  function renderCharts() {
    var rows = validHistory(), peak = 0, netCount = 0, usageCount = 0, i;
    for (i = 0; i < rows.length; i++) {
      if (number(rows[i].cpu) || number(rows[i].mem)) usageCount++;
      if (number(rows[i].rx) || number(rows[i].tx)) netCount++;
      if (number(rows[i].rx)) peak = Math.max(peak, rows[i].rx);
      if (number(rows[i].tx)) peak = Math.max(peak, rows[i].tx);
    }
    $('usage-empty').style.display = usageCount ? 'none' : 'block';
    $('network-empty').style.display = netCount ? 'none' : 'block';
    text('usage-caption', usageCount ? usageCount + ' live samples' : 'Collecting live samples');
    text('network-caption', netCount ? 'Actual rate · ' + netCount + ' samples' : 'Actual transfer rate');
    chart('usage-chart', rows, ['cpu', 'mem'], ['#9ce5cd', '#81b9ed'], 100, false);
    chart('network-chart', rows, ['rx', 'tx'], ['#e8bd7c', '#b0a2e6'], Math.max(1000, peak * 1.2), true);
  }
  function poll() {
    if (inFlight) return;
    inFlight = true;
    var x = new XMLHttpRequest(), settled = false;
    function finish(error) {
      if (settled) return; settled = true; inFlight = false;
      if (error) lastPollError = error;
      renderStatus();
    }
    x.open('GET', '/api/state?_=' + Date.now(), true);
    x.timeout = 8000;
    x.onload = function () {
      if (x.status < 200 || x.status >= 300) { finish('Server response error'); return; }
      var data;
      try { data = JSON.parse(x.responseText); }
      catch (e) { finish('Could not read data'); return; }
      if (!data || !number(data.now) || data.mock) { finish('Waiting for live data'); return; }
      state = data; lastApiAt = Date.now(); clockOffset = data.now - Date.now() / 1000;
      if (number(data.utcOffset)) utcOffset = data.utcOffset;
      lastPollError = '';
      try { updateClock(); renderWeather(); renderMetrics(); renderCharts(); renderStatus(); }
      catch (e) { log('RENDER ' + e.message); finish('Display update error'); return; }
      if (!bootLogged) { bootLogged = true; log('boot v2 viewport=' + window.innerWidth + 'x' + window.innerHeight); }
      finish('');
      if (Date.now() - bootAt > RELOAD_MS && !noteDirty && timerSaved && document.activeElement !== $('note') && document.body.className.indexOf('note-editing') < 0) window.location.reload();
    };
    x.onerror = function () { finish('Network connection error'); };
    x.ontimeout = function () { finish('Waiting for server response'); };
    try { x.send(); } catch (e) { finish('Network connection error'); }
  }
  function noteStatus(message, error) {
    text('note-status', message); $('note-status').className = 'subtle' + (error ? ' error' : '');
  }
  function saveNote() {
    clearTimeout(noteSaveTimer);
    try { localStorage.setItem(NOTE_KEY, $('note').value); noteDirty = false; noteStatus('Saved', false); return true; }
    catch (e) { noteDirty = true; noteStatus('This browser cannot save notes', true); return false; }
  }
  function closeNote() {
    saveNote(); $('note').blur(); document.body.className = document.body.className.replace(/\s*note-editing\b/g, '');
    window.scrollTo(0, 0);
  }
  function initNote() {
    try { var saved = localStorage.getItem(NOTE_KEY); if (saved !== null) { $('note').value = saved; noteStatus('Saved', false); } }
    catch (e) { noteStatus('Note storage unavailable', true); }
    $('note').addEventListener('input', function () { noteDirty = true; noteStatus('Saving', false); clearTimeout(noteSaveTimer); noteSaveTimer = setTimeout(saveNote, 500); });
    $('note').addEventListener('focus', function () { if (document.body.className.indexOf('note-editing') < 0) document.body.className += ' note-editing'; window.scrollTo(0, 0); });
    $('note').addEventListener('keydown', function (e) { if (e.keyCode === 27) closeNote(); });
    $('note-done').addEventListener('click', closeNote);
  }
  function saveTimer() {
    try { localStorage.setItem(TIMER_KEY, JSON.stringify(timer)); timerSaved = true; }
    catch (e) { timerSaved = false; }
  }
  function remaining() {
    return timer.running ? Math.max(0, Math.ceil((timer.deadline - Date.now()) / 1000)) : timer.remaining;
  }
  function renderTimer() {
    var left = remaining();
    if (timer.running && left <= 0) {
      timer.running = false; timer.remaining = 0; timer.deadline = 0; timer.finished = true; saveTimer();
    }
    text('timer-time', pad(Math.floor(left / 60)) + ':' + pad(left % 60));
    className('timer-time', 'timer-time' + (timer.finished ? ' done' : ''));
    text('timer-toggle', timer.running ? 'Pause' : timer.finished ? 'Restart' : 'Start');
    var message = timer.finished ? (timer.duration === 300 ? 'Break complete' : 'Focus session complete') :
      timer.running ? (timer.duration === 300 ? 'Take a short break' : 'Focus on one thing') :
      left < timer.duration ? 'Paused' : (timer.duration === 300 ? 'Time for a short break' : 'Time to focus on one thing');
    if (!timerSaved) message += ' · Auto-save unavailable';
    text('timer-state', message);
    text('timer-title', timer.duration === 300 ? 'Break Timer' : 'Focus Timer');
    var buttons = document.querySelectorAll('[data-minutes]'), i;
    for (i = 0; i < buttons.length; i++) {
      var selected = Number(buttons[i].getAttribute('data-minutes')) * 60 === timer.duration ? 'selected' : '';
      if (buttons[i].className !== selected) buttons[i].className = selected;
    }
  }
  function setDuration(seconds) {
    timer = { duration: seconds, remaining: seconds, running: false, deadline: 0, finished: false }; saveTimer(); renderTimer();
  }
  function initTimer() {
    try {
      var raw = localStorage.getItem(TIMER_KEY), data = raw && JSON.parse(raw);
      if (data && number(data.duration) && (data.duration === 300 || data.duration === 1500 || data.duration === 3000) &&
          number(data.remaining) && data.remaining >= 0 && data.remaining <= data.duration &&
          typeof data.running === 'boolean' && number(data.deadline)) {
        timer = data; timer.finished = data.finished === true;
      }
    } catch (e) { timerSaved = false; }
    var buttons = document.querySelectorAll('[data-minutes]'), i;
    for (i = 0; i < buttons.length; i++) buttons[i].addEventListener('click', function () { setDuration(Number(this.getAttribute('data-minutes')) * 60); });
    $('timer-toggle').addEventListener('click', function () {
      if (timer.running) { timer.remaining = remaining(); timer.running = false; timer.deadline = 0; }
      else { if (timer.remaining <= 0) timer.remaining = timer.duration; timer.deadline = Date.now() + timer.remaining * 1000; timer.running = true; timer.finished = false; }
      saveTimer(); renderTimer();
    });
    $('timer-reset').addEventListener('click', function () { setDuration(timer.duration); });
    renderTimer();
  }
  function tick() { updateClock(); renderTimer(); if (lastFresh !== isFresh(getMP())) renderStatus(); }
  $('refresh').addEventListener('click', poll);
  window.addEventListener('resize', function () { renderCharts(); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { tick(); poll(); } });
  window.addEventListener('pagehide', function () { if (noteDirty) saveNote(); saveTimer(); });
  initNote(); initTimer(); tick(); renderCharts(); poll();
  setInterval(tick, 1000);
  setInterval(poll, POLL_MS);
})();
