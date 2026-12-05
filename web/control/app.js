/* MP remote: Safari 9 compatible ES5, local automatic connection. */
(function () {
  'use strict';
  var TOKEN_KEY = 'mp-remote.token.v1';
  var token = '', state = null, polling = false, busy = false, connected = false;
  var lastSuccess = 0, messageUntil = 0;
  var appNodes = {}, appInfo = {}, selectedWebsite = '';
  var APP_LAYOUT = [
    { id: 'music', name: 'Music', kind: 'app' },
    { id: 'chrome', name: 'Chrome', kind: 'app' },
    { id: 'finder', name: 'Finder', kind: 'app' },
    { id: 'keynote', name: 'Keynote', kind: 'app' },
    { id: 'hwp', name: 'HWP', kind: 'app' },
    { id: 'mail', name: 'Mail', kind: 'app' },
    { id: 'chatgpt', name: 'ChatGPT', kind: 'website' },
    { id: 'claude', name: 'Claude', kind: 'website' },
    { id: 'gemini', name: 'Gemini', kind: 'website' },
    { id: 'youtube', name: 'YouTube', kind: 'website' },
    { id: 'linkedin', name: 'LinkedIn', kind: 'website' },
    { id: 'reddit', name: 'Reddit', kind: 'website' },
    { id: 'x', name: 'X', kind: 'website' },
    { id: 'github', name: 'GitHub', kind: 'website' },
    { id: 'naver', name: 'Naver', kind: 'website' },
    { id: 'googlemap', name: 'Google Map', kind: 'website' },
    { id: 'navermap', name: 'Naver Map', kind: 'website' },
    { id: 'coupang', name: 'Coupang', kind: 'website' }
  ];
  var commands = [], pendingActions = {}, commandTimer = null, commandDue = 0;
  var nextCommandAt = 0, currentCommand = null, mutationRevision = 0, needsPoll = false;
  var volumeTargets = { music: null, audio: null }, volumeAwaiting = { music: false, audio: false };
  var volumeRevisions = { music: 0, audio: 0 };
  var connecting = false, connectFailures = 0, nextConnectAt = 0;
  var libraryLoading = false, libraryVisible = false, libraryTimer = null, searchTimer = null;
  var libraryData = null, libraryHistory = [], libraryRevision = 0;
  var libraryQuery = { view: 'albums', q: '', page: 0, album: '', artist: '', playlist: '', title: 'Albums' };
  function $(id) { return document.getElementById(id); }
  function number(v) { return typeof v === 'number' && isFinite(v); }
  function text(id, value) { var e = $(id), s = String(value); if (e.textContent !== s) e.textContent = s; }
  function className(e, value) { if (e.className !== value) e.className = value; }
  function attribute(e, name, value) { if (e.getAttribute(name) !== value) e.setAttribute(name, value); }
  function disabled(e, value) { value = !!value; if (e.disabled !== value) e.disabled = value; }
  function width(id, value) { if ($(id).style.width !== value) $(id).style.width = value; }
  function clamp(v) { return Math.max(0, Math.min(100, Math.round(v))); }
  function hide(id, yes) { var e = $(id), base = e.className.replace(/\s*hidden\b/g, ''); className(e, base + (yes ? ' hidden' : '')); }
  function timeLabel(v) { if (!number(v) || v < 0) return '—:—'; var t = Math.floor(v), s = t % 60; return Math.floor(t / 60) + ':' + (s < 10 ? '0' : '') + s; }
  function countLabel(v) { return String(Math.max(0, Math.floor(number(v) ? v : 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function connection(label, kind) { text('connection-text', label); className($('connection'), 'connection ' + (kind || '')); }
  function feedback(message, error, permanent) { text('action-message', message); className($('action-message').parentNode, 'footer' + (error ? ' error' : '')); messageUntil = permanent ? Date.now() + 600000 : Date.now() + 6500; }
  function request(method, url, body, callback, timeout) {
    var x = new XMLHttpRequest(), done = false;
    function finish(error, data, status) { if (done) return; done = true; callback(error, data, status || 0); }
    x.open(method, url, true); x.timeout = timeout || 15000;
    if (token && url !== '/api/control/connect') x.setRequestHeader('X-Control-Token', token);
    if (body) x.setRequestHeader('Content-Type', 'application/json');
    x.onload = function () {
      var data;
      try { data = JSON.parse(x.responseText); } catch (e) { finish('Could not read the response from MP.', null, x.status); return; }
      if (x.status < 200 || x.status >= 300 || !data || data.ok === false) {
        finish(data && (data.message || data.error) || 'Could not complete the request.', data, x.status); return;
      }
      finish(null, data, x.status);
    };
    x.onerror = function () { finish('Cannot connect to MP. Check that both devices use the same network.'); };
    x.ontimeout = function () { finish('MP has not responded yet. Please check again shortly.'); };
    try { x.send(body ? JSON.stringify(body) : null); } catch (e) { finish('Cannot connect to MP.'); }
  }
  function resetConnection() {
    token = ''; connected = false; lastSuccess = 0;
    try { localStorage.removeItem(TOKEN_KEY); } catch (e) {}
    nextConnectAt = Math.max(nextConnectAt, Date.now() + 5000);
    connection('Reconnecting to MP', 'waiting'); controlsEnabled();
    if (libraryVisible) text('library-summary', 'Reconnecting to MP…');
  }
  function connect() {
    if (token || connecting || Date.now() < nextConnectAt) return;
    connecting = true; nextConnectAt = Date.now() + 5000;
    connection('Connecting to MP', 'waiting'); controlsEnabled();
    request('POST', '/api/control/connect', {}, function (error, data) {
      connecting = false;
      if (error || !data || typeof data.token !== 'string' || !data.token) {
        connectFailures++; nextConnectAt = Date.now() + Math.min(60000, 5000 * Math.pow(2, Math.min(connectFailures - 1, 4)));
        connection('Waiting for MP', 'offline'); feedback(error || 'MP is not available yet. Reconnecting automatically.', true); controlsEnabled(); return;
      }
      token = data.token; connectFailures = 0;
      try { localStorage.setItem(TOKEN_KEY, token); } catch (e) {}
      connection('Checking MP connection', 'waiting'); poll();
    });
  }
  function renderApps(apps) {
    var list = apps || [], parent = $('app-list'), i, item, node, info, label, running, selected;
    appInfo = {};
    for (i = 0; i < list.length; i++) if (list[i] && typeof list[i].id === 'string') appInfo[list[i].id] = list[i];
    for (i = 0; i < APP_LAYOUT.length; i++) {
      item = APP_LAYOUT[i]; node = appNodes[item.id]; info = appInfo[item.id];
      if (!node) {
        var button = document.createElement('button');
        button.type = 'button'; button.className = 'app-button';
        button.setAttribute('data-app', item.id);
        var tile = document.createElement('span'); tile.className = 'dl-icon-tile'; tile.setAttribute('aria-hidden','true');
        var art = document.createElement('img'); art.className = 'dl-launch-icon'; art.setAttribute('alt',''); art.setAttribute('aria-hidden','true');
        art.onerror = function () { this.style.display = 'none'; var host = this.parentNode; if (!host.getAttribute('data-fallback')) { var letter = document.createElement('span'); letter.className = 'dl-icon-letter'; letter.appendChild(document.createTextNode((host.parentNode.getAttribute('data-app') || '?').charAt(0).toUpperCase())); host.appendChild(letter); host.setAttribute('data-fallback', '1'); } };
        art.src = '/control/assets/' + item.id + '.png'; tile.appendChild(art); button.appendChild(tile);
        var caption = document.createElement('span'); caption.className = 'dl-launch-name'; caption.appendChild(document.createTextNode(item.name)); button.appendChild(caption);
        button.addEventListener('click', function () { action('app.open', { app: this.getAttribute('data-app') }); });
        parent.appendChild(button); node = appNodes[item.id] = { button: button };
      }
      running = !!(info && info.running && item.kind === 'app');
      selected = item.kind === 'website' && item.id === selectedWebsite;
      className(node.button, 'app-button' + (running ? ' running' : '') + (selected ? ' selected' : ''));
      label = 'Open ' + item.name + ' on MP';
      if (running) label += ', running';
      if (selected) label += ', last selected';
      if (info && info.available === false) label += ', unavailable';
      attribute(node.button, 'aria-label', label);
      attribute(node.button, 'aria-busy', pendingActions['app.open:' + item.id] ? 'true' : 'false');
    }
    hide('apps-empty', true);
  }
  function liveControls() { return connected && Date.now() - lastSuccess <= 20000 && !connecting; }
  function shownVolume(kind) { return number(volumeTargets[kind]) ? volumeTargets[kind] : state && state[kind] && state[kind].volume; }
  function renderVolumes() {
    var music = shownVolume('music'), audio = shownVolume('audio');
    text('music-volume-value', number(music) ? clamp(music) + '%' : '—');
    width('music-volume-meter', number(music) ? clamp(music) + '%' : '0%');
    text('audio-volume-value', number(audio) ? clamp(audio) : '—');
    width('audio-volume-meter', number(audio) ? clamp(audio) + '%' : '0%');
    attribute($('music-volume-value'), 'aria-busy', number(volumeTargets.music) ? 'true' : 'false');
    attribute($('audio-volume-value'), 'aria-busy', number(volumeTargets.audio) ? 'true' : 'false');
  }
  function controlsEnabled() {
    var live = liveControls(), m = state && state.music || {}, music = live && m.running && m.permission === 'granted';
    var ids = ['music-previous', 'music-next'], i;
    for (i = 0; i < ids.length; i++) disabled($(ids[i]), !music || !m.track || pendingActions[ids[i].replace('music-', 'music.')]);
    disabled($('music-toggle'), !music || pendingActions['music.toggle']);
    disabled($('music-open'), !live || pendingActions['music.open']);
    disabled($('music-choose'), !music);
    disabled($('music-authorize'), !live || pendingActions['music.authorize']);
    disabled($('music-shuffle'), !music || typeof m.shuffle !== 'boolean' || pendingActions['music.shuffle']);
    disabled($('music-repeat'), !music || ['off', 'all', 'one'].indexOf(m.repeat) < 0 || pendingActions['music.repeat']);
    var mv = shownVolume('music'), av = shownVolume('audio');
    disabled($('music-volume-down'), !music || !number(mv) || mv <= 0);
    disabled($('music-volume-up'), !music || !number(mv) || mv >= 100);
    var a = state && state.audio || {};
    disabled($('audio-volume-down'), !live || !number(av) || av <= 0);
    disabled($('audio-volume-up'), !live || !number(av) || av >= 100);
    disabled($('audio-mute'), !live || typeof a.muted !== 'boolean' || pendingActions['audio.mute']);
    var apps = document.querySelectorAll('[data-app]');
    for (i = 0; i < apps.length; i++) {
      var id = apps[i].getAttribute('data-app'), info = appInfo[id];
      disabled(apps[i], !live || !info || info.available === false || pendingActions['app.open:' + id]);
    }
    disabled($('refresh'), connecting);
    disabled($('library-refresh'), !music || pendingActions['music.library.refresh']);
    var libraryReady = live && libraryData && libraryData.status === 'ready';
    disabled($('library-prev'), !libraryReady || libraryQuery.page <= 0);
    disabled($('library-next'), !libraryReady || !libraryData.hasMore);
    disabled($('library-play'), !libraryReady || !music || !libraryData.totalItems || pendingActions['music.playAlbum'] || pendingActions['music.playPlaylist']);
    var items = $('library-list').getElementsByTagName('button');
    for (i = 0; i < items.length; i++) disabled(items[i], !libraryReady);
  }
  /* Only request artwork when the displayed track changes; avoid flicker during status polls. */
  var artworkKey = '', artworkBlobURL = '', artworkRetryAt = 0;
  function artworkFallback() {
    var img = $('music-cover'), fallback = $('music-cover-fallback'), coverBox = img && img.parentNode;
    if (coverBox) { coverBox.style.backgroundImage = 'none'; coverBox.style.backgroundSize = '100% 100%'; }
    if (img) { img.className = 'hidden'; img.removeAttribute('src'); }
    if (fallback) fallback.className = '';
    if (artworkBlobURL) { try { URL.revokeObjectURL(artworkBlobURL); } catch (e) {} artworkBlobURL = ''; }
  }
  function updateArtwork(track) {
    var key = track && track.name ? [track.name,track.artist || '',track.album || ''].join('\n') : '';
    if (!key) { if (artworkKey) { artworkKey = ''; artworkFallback(); } return; }
    if (artworkKey === key && Date.now() < artworkRetryAt) return;
    artworkKey = key; artworkRetryAt = Date.now() + 180000;
    artworkFallback();
    if (!token || !connected) return;
    request('POST', '/api/control/action', {action:'music.artwork'}, function(error, data) {
      if (artworkKey !== key || error || !data || !data.available) return;
      var xhr = new XMLHttpRequest();
      xhr.open('GET', '/api/control/artwork?_=' + Date.now(), true);
      xhr.setRequestHeader('X-Control-Token', token);
      try { xhr.responseType = 'blob'; } catch (e) { return; }
      xhr.onload = function() {
        if (artworkKey !== key || xhr.status !== 200 || !xhr.response) return;
        var img = $('music-cover'), fallback = $('music-cover-fallback'), objectURL;
        if (!img) return;
        try { objectURL = URL.createObjectURL(xhr.response); } catch (e) { return; }
        img.onload = function() {
          if (artworkKey === key && img.naturalWidth > 0 && img.naturalHeight > 0) {
            /* iOS 9 WebKit: use the fixed-size parent background, not object-fit on an absolute-positioned IMG.
               Cached artwork is already a square 220x220 JPEG from MP. */
            var coverBox = img.parentNode;
            coverBox.style.backgroundImage = 'url("' + objectURL + '")';
            coverBox.style.backgroundPosition = 'center center';
            coverBox.style.backgroundRepeat = 'no-repeat';
            coverBox.style.backgroundSize = '100% 100%';
            img.className = 'hidden';
            if (fallback) fallback.className = 'hidden';
          }
        };
        img.onerror = function() { artworkFallback(); };
        artworkBlobURL = objectURL; img.src = objectURL;
      };
      xhr.onerror = function() {};
      try { xhr.send(); } catch (e) {}
    }, 11000);
  }
  function render() {
    if (!state) { controlsEnabled(); return; }
    var m = state.music || {}, a = state.audio || {}, track = m.track || {}, labels = { playing: 'Playing', paused: 'Paused', stopped: 'Stopped', closed: 'Music is closed', unavailable: 'Checking Music connection' };
    text('music-state', labels[m.state] || 'Checking status');
    className($('music-state'), 'music-state' + (m.state === 'playing' ? ' playing' : ''));
    text('track-name', track.name || (m.permission === 'required' || m.permission === 'denied' ? 'Allow Music control' : m.running ? 'Choose music to play' : 'Open Music on MP'));
    text('track-artist', track.artist || (m.running ? 'Browse albums, artists, playlists and songs' : 'Use Open on MP to launch Music'));
    text('track-album', track.album || '');
    updateArtwork(track);
    text('position', timeLabel(m.position)); text('duration', timeLabel(track.duration));
    width('music-progress', number(m.position) && number(track.duration) && track.duration > 0 ? clamp(m.position / track.duration * 100) + '%' : '0%');
    text('music-toggle', !m.track ? '♫' : m.state === 'playing' ? 'Ⅱ' : '▶');
    text('music-shuffle', 'Shuffle: ' + (m.shuffle === true ? 'On' : m.shuffle === false ? 'Off' : '—'));
    className($('music-shuffle'), 'option-button' + (m.shuffle === true ? ' active' : ''));
    attribute($('music-shuffle'), 'aria-pressed', m.shuffle === true ? 'true' : 'false');
    text('music-repeat', 'Repeat: ' + ({ off: 'Off', all: 'All', one: 'One' }[m.repeat] || '—'));
    className($('music-repeat'), 'option-button' + (m.repeat === 'all' || m.repeat === 'one' ? ' active' : ''));
    renderVolumes();
    var notice = m.message || '', queue = state.queue || m.queue;
    if (queue && queue.status === 'building') notice = 'Preparing album… ' + countLabel(queue.done) + (number(queue.total) && queue.total ? ' of ' + countLabel(queue.total) : '') + ' songs.';
    if (queue && queue.status === 'error') notice = queue.message || queue.error || 'Could not prepare this album. Please try again.';
    if (!notice && m.permission === 'required') notice = 'Choose Allow Music Control, then approve the macOS dialog on MP.';
    if (!notice && m.permission === 'denied') notice = 'On MP, allow Music control in System Settings → Privacy & Security → Automation.';
    text('music-message', notice);
    hide('music-authorize', m.permission !== 'required' && m.permission !== 'unknown');
    hide('music-notice', !notice && m.permission !== 'required' && m.permission !== 'unknown');
    text('audio-mute', a.muted === true ? 'Unmute' : 'Mute');
    className($('audio-mute'), 'quiet-button' + (a.muted === true ? ' active' : ''));
    renderApps(state.apps); controlsEnabled();
  }
  function poll() {
    if (!token) { connect(); return; }
    if (polling || busy || connecting || (commands.length && liveControls())) { needsPoll = true; return; }
    var revision = mutationRevision;
    polling = true; needsPoll = false;
    request('GET', '/api/control/state?_=' + Date.now(), null, function (error, data, status) {
      polling = false;
      if (status === 401) { resetConnection(); return; }
      if (error) {
        if (!lastSuccess || Date.now() - lastSuccess > 20000) {
          connected = false; connection('Waiting for MP', 'offline'); feedback(error, true); controlsEnabled();
        }
        return;
      }
      connected = true; lastSuccess = Date.now(); connection('Connected to MP');
      // A read started before a tap must never undo the tap or its acknowledgement.
      if (revision !== mutationRevision) { needsPoll = true; scheduleCommands(0); return; }
      state = data;
      var kinds = ['music', 'audio'], i, kind;
      for (i = 0; i < kinds.length; i++) {
        kind = kinds[i];
        if (volumeAwaiting[kind] && state[kind] && number(state[kind].volume)) {
          volumeTargets[kind] = null; volumeAwaiting[kind] = false;
        }
      }
      if (Date.now() > messageUntil) feedback('Music plays on MP. Controls stay up to date automatically.', false);
      render();
      if (commands.length) scheduleCommands(0);
      if (libraryVisible && !libraryData && !libraryLoading) loadLibrary();
    });
  }
  function commandKey(body) { return body.action === 'app.open' ? body.action + ':' + body.app : body.action; }
  function scheduleCommands(delay) {
    var due = Math.max(Date.now() + (delay || 0), nextCommandAt);
    if (commandTimer !== null && due >= commandDue) return;
    if (commandTimer !== null) clearTimeout(commandTimer);
    commandDue = due;
    commandTimer = setTimeout(function () { commandTimer = null; drainCommands(); }, Math.max(0, due - Date.now()));
  }
  function queueVolume(kind, retries) {
    if (!number(volumeTargets[kind])) return;
    var i;
    for (i = 0; i < commands.length; i++) if (commands[i].kind === kind) {
      commands[i].body.value = volumeTargets[kind]; commands[i].revision = volumeRevisions[kind];
      if (retries) commands[i].retries = Math.max(commands[i].retries, retries);
      return;
    }
    commands.push({ body: { action: kind + '.volume', value: volumeTargets[kind] },
      key: kind + '.volume', kind: kind, revision: volumeRevisions[kind], retries: retries || 0 });
  }
  function volumeReadback(data, kind) {
    if (data && number(data.value)) return clamp(data.value);
    if (data && data[kind] && number(data[kind].volume)) return clamp(data[kind].volume);
    if (data && number(data.volume)) return clamp(data.volume);
    return null;
  }
  function finishCommand(command, error, data, status) {
    busy = false; currentCommand = null; needsPoll = true;
    if (!error) { connected = true; lastSuccess = Date.now(); connection('Connected to MP'); }
    var kind = command.kind, retry = status === 429 || data && data.error === 'busy';
    if (kind && error && (status === 0 || status === 503 || data && data.error === 'bridge_timeout')) retry = true;
    if (status === 401) {
      if (kind) queueVolume(kind, command.retries + 1); else commands.unshift(command);
      resetConnection(); return;
    }
    if (error && retry && command.retries < 3) {
      var delay = Math.max(400, data && number(data.retryAfterMs) ? data.retryAfterMs : 500 * (command.retries + 1));
      nextCommandAt = Math.max(nextCommandAt, Date.now() + delay);
      if (kind) queueVolume(kind, command.retries + 1);
      else { command.retries++; commands.unshift(command); }
      if (kind && status !== 429) feedback('Waiting for MP to confirm the volume…', false);
      scheduleCommands(delay); return;
    }
    if (kind) {
      if (error) {
        commands = commands.filter(function (item) { return item.kind !== kind; });
        volumeTargets[kind] = null; volumeAwaiting[kind] = false;
        feedback(error, true);
      } else {
        var actual = volumeReadback(data, kind);
        if (number(actual) && state && state[kind]) state[kind].volume = actual;
        if (kind === 'audio' && data && data.audio && typeof data.audio.muted === 'boolean' && state && state.audio) state.audio.muted = data.audio.muted;
        if (volumeRevisions[kind] === command.revision) {
          if (number(actual)) { volumeTargets[kind] = null; volumeAwaiting[kind] = false; }
          else volumeAwaiting[kind] = true;
        }
      }
      renderVolumes(); controlsEnabled();
    } else {
      delete pendingActions[command.key];
      if (!error && command.body.action === 'app.open') {
        for (var appIndex = 0; appIndex < APP_LAYOUT.length; appIndex++) {
          if (APP_LAYOUT[appIndex].id === command.body.app && APP_LAYOUT[appIndex].kind === 'website') selectedWebsite = command.body.app;
        }
      }
      var message = error || data && data.message || 'Request completed.';
      if (!error && data && data.accepted) {
        var queue = data.queue || {};
        message = command.body.action === 'music.playAlbum' ? 'Preparing album…' : 'Preparing music…';
        if (number(queue.done)) message += ' ' + countLabel(queue.done) + (number(queue.total) && queue.total ? ' of ' + countLabel(queue.total) : '') + ' songs.';
        message += ' Playback starts when ready.';
      }
      if (!error && command.body.action === 'music.library.refresh') {
        libraryData = null; libraryRevision++;
        message = 'Refreshing your Music library…'; text('library-summary', message);
      }
      feedback(message, !!error); renderApps(state && state.apps); controlsEnabled();
    }
    scheduleCommands(0);
  }
  function drainCommands() {
    if (busy || connecting) return;
    if (!commands.length) { if (needsPoll) poll(); return; }
    if (!liveControls()) { poll(); return; }
    if (Date.now() < nextCommandAt) { scheduleCommands(0); return; }
    var command = commands.shift();
    busy = true; currentCommand = command; nextCommandAt = Date.now() + 300;
    request('POST', '/api/control/action', command.body, function (error, data, status) {
      finishCommand(command, error, data, status);
    }, command.body.action === 'music.authorize' ? 65000 : 15000);
  }
  function action(name, extra) {
    if (!token || !liveControls()) return;
    var body = { action: name }, key;
    if (extra) for (key in extra) if (Object.prototype.hasOwnProperty.call(extra, key)) body[key] = extra[key];
    key = commandKey(body);
    if (pendingActions[key]) return;
    if (commands.length >= 24) { feedback('MP is completing your previous requests. Please wait a moment.', true); return; }
    pendingActions[key] = true; mutationRevision++; needsPoll = true;
    commands.push({ body: body, key: key, retries: 0 });
    renderApps(state && state.apps); controlsEnabled();
    feedback(name === 'music.authorize' ? 'On MP, approve the macOS dialog to allow Music control.' : 'Sending the request to MP.', false);
    scheduleCommands(0);
  }
  function volume(kind, delta) {
    if (!token || !liveControls()) return;
    if (kind === 'music' && !(state && state.music && state.music.running && state.music.permission === 'granted')) return;
    var current = shownVolume(kind);
    if (!number(current)) return;
    var target = clamp(current + delta);
    if (target === current) return;
    volumeTargets[kind] = target; volumeAwaiting[kind] = false;
    volumeRevisions[kind]++; mutationRevision++; needsPoll = true;
    queueVolume(kind, 0); renderVolumes(); controlsEnabled(); scheduleCommands(80);
  }
  function copyQuery(q) { return { view: q.view, q: q.q, page: q.page, album: q.album, artist: q.artist, playlist: q.playlist, title: q.title }; }
  function clearLibraryTimer() { if (libraryTimer !== null) { clearTimeout(libraryTimer); libraryTimer = null; } }
  function scheduleLibrary(delay) { clearLibraryTimer(); if (libraryVisible) libraryTimer = setTimeout(function () { libraryTimer = null; loadLibrary(); }, delay); }
  function closeLibrary() {
    libraryVisible = false; clearLibraryTimer();
    if (searchTimer !== null) { clearTimeout(searchTimer); searchTimer = null; }
    hide('library-modal', true); $('library-modal').setAttribute('aria-hidden', 'true');
    document.body.className = document.body.className.replace(/\s*library-open\b/g, '');
  }
  function libraryHeader() {
    var q = libraryQuery, tabs = document.querySelectorAll('[data-view]'), active = q.album ? (q.artist ? 'artists' : 'albums') : q.playlist ? 'playlists' : q.artist ? 'artists' : q.view, i;
    for (i = 0; i < tabs.length; i++) {
      var selected = tabs[i].getAttribute('data-view') === active;
      tabs[i].className = 'library-tab' + (selected ? ' active' : ''); tabs[i].setAttribute('aria-selected', selected ? 'true' : 'false');
    }
    text('library-title', 'Choose Music');
    $('library-search').setAttribute('placeholder', 'Search ' + (q.album || q.playlist ? 'songs in this ' + (q.album ? 'album' : 'playlist') : q.artist ? 'this artist’s albums' : q.view));
    hide('library-context', !libraryHistory.length); text('library-breadcrumb', q.title);
    hide('library-play', !q.album && !q.playlist); text('library-play', q.playlist ? 'Play Playlist' : 'Play Album');
    text('library-footer', q.album || q.playlist ? 'Select a song, or play the whole ' + (q.album ? 'album.' : 'playlist.') : 'Browse your Music library. Playback stays on MP.');
  }
  function navigateLibrary(q, remember) {
    if (remember) libraryHistory.push(copyQuery(libraryQuery));
    libraryQuery = q; libraryRevision++; libraryData = null;
    if (searchTimer !== null) { clearTimeout(searchTimer); searchTimer = null; }
    $('library-search').value = q.q;
    libraryHeader(); text('library-summary', 'Loading ' + q.view + '…');
    $('library-list').scrollTop = 0; controlsEnabled(); loadLibrary();
  }
  function libraryItem(item) {
    var button = document.createElement('button'), title = document.createElement('span'), subtitle = document.createElement('span'), detail = document.createElement('span');
    var song = item.type === 'song';
    button.type = 'button'; button.className = song ? 'library-track' : 'library-tile';
    title.className = 'library-track-title'; title.textContent = item.name || (song ? 'Untitled song' : 'Untitled ' + item.type);
    subtitle.className = 'library-track-subtitle';
    if (song) {
      subtitle.textContent = (item.artist || 'Unknown artist') + (item.album ? ' · ' + item.album : '');
      detail.className = 'library-track-duration'; detail.textContent = timeLabel(item.duration); button.appendChild(detail);
    } else if (item.type === 'album') {
      subtitle.textContent = (item.artist || 'Unknown artist') + ' · ' + countLabel(item.trackCount) + (item.trackCount === 1 ? ' song' : ' songs');
    } else if (item.type === 'artist') {
      subtitle.textContent = countLabel(item.albumCount) + (item.albumCount === 1 ? ' album' : ' albums') + ' · ' + countLabel(item.trackCount) + ' songs';
    } else subtitle.textContent = countLabel(item.trackCount) + (item.trackCount === 1 ? ' song' : ' songs');
    button.appendChild(title); button.appendChild(subtitle);
    button.addEventListener('click', function () {
      if (!liveControls()) return;
      if (song) {
        var selection = { track: item.id };
        if (libraryQuery.playlist) selection.playlist = libraryQuery.playlist;
        closeLibrary(); action('music.playTrack', selection); return;
      }
      var q = { view: item.type === 'artist' ? 'albums' : 'songs', q: '', page: 0, album: '', artist: '', playlist: '', title: item.name || 'Music library' };
      if (item.type === 'album') { q.album = item.id; q.artist = libraryQuery.artist; }
      if (item.type === 'artist') q.artist = item.id;
      if (item.type === 'playlist') q.playlist = item.id;
      navigateLibrary(q, true);
    });
    return button;
  }
  function renderLibrary(data) {
    if (number(data.page) && data.page >= 0) libraryQuery.page = Math.floor(data.page);
    var list = $('library-list'), items = data.items || [], i, total = number(data.totalItems) ? data.totalItems : items.length;
    while (list.firstChild) list.removeChild(list.firstChild);
    list.className = 'library-list' + (libraryQuery.view !== 'songs' ? ' library-tiles' : '');
    if (data.status === 'building') {
      var progress = data.progress || {};
      text('library-summary', 'Preparing your Music library: ' + countLabel(progress.done) + (number(progress.total) && progress.total ? ' of ' + countLabel(progress.total) : '') + ' songs. This updates automatically.');
      text('library-page', 'Preparing library'); scheduleLibrary(2000); controlsEnabled(); return;
    }
    if (data.status === 'unavailable') {
      text('library-summary', data.message || 'Music library is unavailable. Open Music on MP, then try again.'); text('library-page', 'Library unavailable'); controlsEnabled(); return;
    }
    for (i = 0; i < items.length; i++) if (items[i] && typeof items[i].id === 'string') list.appendChild(libraryItem(items[i]));
    var pageSize = number(data.pageSize) && data.pageSize > 0 ? data.pageSize : 40;
    var start = libraryQuery.page * pageSize + 1, end = Math.min(total, start + items.length - 1);
    var label = libraryQuery.view;
    if (total === 1 && label.charAt(label.length - 1) === 's') label = label.slice(0, -1);
    text('library-summary', total ? countLabel(start) + '–' + countLabel(end) + ' of ' + countLabel(total) + ' ' + label + (libraryQuery.q ? ' matching “' + libraryQuery.q + '”' : '') + '.' : (libraryQuery.q ? 'No ' + label + ' match your search.' : data.message || 'No ' + label + ' in this view.'));
    text('library-page', 'Page ' + (libraryQuery.page + 1) + ' of ' + Math.max(1, Math.ceil(total / pageSize)));
    if (data.updating) {
      text('library-summary', $('library-summary').textContent + ' Updating library…');
      scheduleLibrary(2000);
    }
    controlsEnabled();
  }
  function loadLibrary() {
    if (!libraryVisible) return;
    if (!token || !connected) { text('library-summary', 'Connecting to MP…'); libraryData = null; poll(); return; }
    if (libraryLoading || polling || busy) { scheduleLibrary(350); return; }
    clearLibraryTimer();
    var q = copyQuery(libraryQuery), revision = libraryRevision;
    var url = '/api/control/library?view=' + encodeURIComponent(q.view) + '&q=' + encodeURIComponent(q.q) + '&page=' + q.page;
    if (q.album) url += '&album=' + encodeURIComponent(q.album);
    if (q.artist && !q.album) url += '&artist=' + encodeURIComponent(q.artist);
    if (q.playlist) url += '&playlist=' + encodeURIComponent(q.playlist);
    libraryLoading = true; controlsEnabled();
    request('GET', url, null, function (error, data, status) {
      libraryLoading = false;
      if (status === 401) { libraryData = null; resetConnection(); return; }
      if (!libraryVisible) { controlsEnabled(); return; }
      if (revision !== libraryRevision) { controlsEnabled(); loadLibrary(); return; }
      if (error) { libraryData = null; text('library-summary', error); text('library-page', 'Unable to load'); controlsEnabled(); return; }
      libraryData = data; renderLibrary(data);
    }, 15000);
  }
  function openLibrary() {
    if (!token || !liveControls()) return;
    libraryVisible = true; hide('library-modal', false); $('library-modal').setAttribute('aria-hidden', 'false');
    document.body.className += ' library-open'; libraryHeader(); $('library-search').value = libraryQuery.q;
    $('library-close').focus(); loadLibrary();
  }
  function searchLibrary() {
    if (searchTimer !== null) clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      searchTimer = null; var q = copyQuery(libraryQuery); q.q = $('library-search').value.replace(/^\s+|\s+$/g, ''); q.page = 0;
      navigateLibrary(q, false);
    }, 500);
  }
  function bindVolumeTap(id, kind, delta) {
    var button = $(id), touchID = null, startX = 0, startY = 0, moved = false, ignoreClickUntil = 0;
    button.addEventListener('touchstart', function (event) {
      if (button.disabled || !event.touches || event.touches.length !== 1) { touchID = null; return; }
      var touch = event.touches[0]; touchID = touch.identifier; startX = touch.clientX; startY = touch.clientY; moved = false;
    }, false);
    button.addEventListener('touchmove', function (event) {
      var touches = event.touches || [], i;
      for (i = 0; i < touches.length; i++) if (touches[i].identifier === touchID && (Math.abs(touches[i].clientX - startX) > 12 || Math.abs(touches[i].clientY - startY) > 12)) moved = true;
    }, false);
    button.addEventListener('touchend', function (event) {
      var touches = event.changedTouches || [], i, ended = false;
      for (i = 0; i < touches.length; i++) if (touches[i].identifier === touchID) ended = true;
      if (!ended) return;
      touchID = null; ignoreClickUntil = Date.now() + 700;
      if (moved || button.disabled) return;
      event.preventDefault(); volume(kind, delta);
    }, false);
    button.addEventListener('touchcancel', function () { touchID = null; moved = true; }, false);
    button.addEventListener('click', function () {
      if (Date.now() < ignoreClickUntil || button.disabled) return;
      volume(kind, delta);
    });
  }
  $('music-toggle').addEventListener('click', function () { if (state && state.music && !state.music.track) openLibrary(); else action('music.toggle'); });
  $('music-previous').addEventListener('click', function () { action('music.previous'); });
  $('music-next').addEventListener('click', function () { action('music.next'); });
  $('music-open').addEventListener('click', function () { action('music.open'); });
  $('music-choose').addEventListener('click', openLibrary);
  $('music-shuffle').addEventListener('click', function () { if (state && state.music && typeof state.music.shuffle === 'boolean') action('music.shuffle', { value: state.music.shuffle ? 0 : 1 }); });
  $('music-repeat').addEventListener('click', function () { var m = state && state.music, next = { off: 'all', all: 'one', one: 'off' }; if (m && next[m.repeat]) action('music.repeat', { mode: next[m.repeat] }); });
  $('library-close').addEventListener('click', closeLibrary);
  $('library-refresh').addEventListener('click', function () { action('music.library.refresh'); });
  $('library-modal').addEventListener('click', function (e) { if (e.target === $('library-modal')) closeLibrary(); });
  document.addEventListener('keydown', function (e) { if (e.keyCode === 27 && libraryVisible) closeLibrary(); });
  var tabs = document.querySelectorAll('[data-view]'), i;
  for (i = 0; i < tabs.length; i++) tabs[i].addEventListener('click', function () {
    var view = this.getAttribute('data-view'); libraryHistory = [];
    navigateLibrary({ view: view, q: '', page: 0, album: '', artist: '', playlist: '', title: this.textContent }, false);
  });
  $('library-search').addEventListener('input', searchLibrary);
  $('library-search').addEventListener('search', searchLibrary);
  $('library-clear').addEventListener('click', function () { var q = copyQuery(libraryQuery); q.q = ''; q.page = 0; navigateLibrary(q, false); });
  $('library-back').addEventListener('click', function () { if (libraryHistory.length) navigateLibrary(libraryHistory.pop(), false); });
  $('library-prev').addEventListener('click', function () { if (!liveControls() || libraryQuery.page <= 0) return; var q = copyQuery(libraryQuery); q.page--; navigateLibrary(q, false); });
  $('library-next').addEventListener('click', function () { if (!liveControls() || !libraryData || !libraryData.hasMore) return; var q = copyQuery(libraryQuery); q.page++; navigateLibrary(q, false); });
  $('library-play').addEventListener('click', function () {
    if (!liveControls()) return;
    if (libraryQuery.album) { closeLibrary(); action('music.playAlbum', { album: libraryQuery.album }); }
    else if (libraryQuery.playlist) { closeLibrary(); action('music.playPlaylist', { playlist: libraryQuery.playlist }); }
  });
  $('music-authorize').addEventListener('click', function () { action('music.authorize'); });
  bindVolumeTap('music-volume-down', 'music', -5);
  bindVolumeTap('music-volume-up', 'music', 5);
  bindVolumeTap('audio-volume-down', 'audio', -5);
  bindVolumeTap('audio-volume-up', 'audio', 5);
  $('audio-mute').addEventListener('click', function () { if (state && state.audio && typeof state.audio.muted === 'boolean') action('audio.mute', { value: state.audio.muted ? 0 : 1 }); });
  $('refresh').addEventListener('click', poll);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { poll(); if (libraryVisible) scheduleLibrary(500); } });
  if (window.navigator.standalone) hide('home-hint', true);
  try { token = localStorage.getItem(TOKEN_KEY) || ''; } catch (e) {}
  renderApps(null); controlsEnabled(); poll();
  setInterval(function () {
    if (!busy && lastSuccess && Date.now() - lastSuccess > 20000) { connected = false; connection('Checking MP connection', 'offline'); controlsEnabled(); }
    if (!document.hidden) poll();
  }, 5000);
})();
