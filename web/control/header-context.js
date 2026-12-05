/* MP Remote header: Safari 9 compatible, independent of Music controls. */
(function () {
  'use strict';
  var TOKEN_KEY = 'mp-remote.token.v1';
  var clockOffset = 0, utcOffset = 32400;
  var dashboardBusy = false, calendarBusy = false, calendarRevision = 0;
  var calendarData = null, dashboardSeen = false;
  var calendarRetry = null, approvalUntil = 0, authorizationBusy = false;
  var weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function $(id) { return document.getElementById(id); }
  function number(value) { return typeof value === 'number' && isFinite(value); }
  function text(id, value) { var element = $(id), next = String(value); if (element && element.textContent !== next) element.textContent = next; }
  function attribute(element, name, value) { if (element && element.getAttribute(name) !== value) element.setAttribute(name, value); }
  function hide(id, hidden) {
    var element = $(id), base = element.className.replace(/\s*hidden\b/g, ''), next = base + (hidden ? ' hidden' : '');
    if (element.className !== next) element.className = next;
  }
  function pad(value) { return value < 10 ? '0' + value : String(value); }
  function now() { return Date.now() + clockOffset; }
  function localDate(milliseconds) { return new Date(milliseconds + utcOffset * 1000); }
  function dayKey(date) { return date.getUTCFullYear() + '-' + pad(date.getUTCMonth() + 1) + '-' + pad(date.getUTCDate()); }
  function clockTime(date) { return pad(date.getUTCHours()) + ':' + pad(date.getUTCMinutes()); }
  function readToken() { try { return window.localStorage.getItem(TOKEN_KEY) || ''; } catch (error) { return ''; } }
  function updateClock() {
    var date = localDate(now()), hours = Math.floor(Math.abs(utcOffset) / 3600), minutes = Math.floor(Math.abs(utcOffset) % 3600 / 60);
    var zone = (utcOffset < 0 ? '-' : '+') + pad(hours) + ':' + pad(minutes);
    text('remote-clock', clockTime(date));
    attribute($('remote-clock'), 'datetime', dayKey(date) + 'T' + clockTime(date) + ':00' + zone);
    text('remote-date', ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][date.getUTCDay()] + ', ' + ['January','February','March','April','May','June','July','August','September','October','November','December'][date.getUTCMonth()] + ' ' + date.getUTCDate());
    attribute($('remote-date'), 'title', dayKey(date));
  }
  function request(method, url, body, token, callback) {
    var xhr = new XMLHttpRequest(), complete = false;
    function finish(error, data, status) { if (complete) return; complete = true; callback(error, data, status || 0); }
    xhr.open(method, url, true); xhr.timeout = 12000;
    if (token) xhr.setRequestHeader('X-Control-Token', token);
    if (body) xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.onload = function () {
      var data;
      try { data = JSON.parse(xhr.responseText); } catch (error) { finish('Could not read MP context.', null, xhr.status); return; }
      if (xhr.status < 200 || xhr.status >= 300 || !data || data.ok === false) { finish(data && data.message || 'MP context is unavailable.', data, xhr.status); return; }
      finish(null, data, xhr.status);
    };
    xhr.onerror = function () { finish('MP context is unavailable.'); };
    xhr.ontimeout = function () { finish('MP context has not responded.'); };
    try { xhr.send(body ? JSON.stringify(body) : null); } catch (error) { finish('MP context is unavailable.'); }
  }
  /* Use the same conditions and icon symbols as MP Dashboard. */
  function weatherKind(code, day) {
    var bright = day !== 0;
    if (code === 0) return { icon: bright ? 'sun' : 'moon', label: bright ? 'Clear' : 'Clear night' };
    if (code === 1) return { icon: bright ? 'sun' : 'moon', label: 'Mostly clear' };
    if (code === 2) return { icon: bright ? 'cloud-sun' : 'cloud-moon', label: 'Partly cloudy' };
    if (code === 3) return { icon: 'cloud', label: 'Overcast' };
    if (code === 45 || code === 48) return { icon: 'cloud-fog', label: 'Fog' };
    if (code >= 51 && code <= 57) return { icon: 'cloud-rain', label: 'Drizzle' };
    if (code >= 61 && code <= 67) return { icon: 'cloud-rain', label: code >= 65 ? 'Heavy rain' : 'Rain' };
    if (code >= 71 && code <= 77 || code === 85 || code === 86) return { icon: 'cloud-snow', label: 'Snow' };
    if (code >= 80 && code <= 82) return { icon: 'cloud-rain', label: 'Showers' };
    if (code >= 95) return { icon: 'cloud-lightning', label: 'Thunderstorm' };
    return { icon: 'cloud', label: 'Weather' };
  }
  function updateWeather(data) {
    var weather = data.weather || {}, current = weather.current || {};
    if (number(current.temp)) {
      var kind = weatherKind(current.code, current.day), icon = $('remote-weather-icon');
      var details = [], forecast = [], hours = weather.hourly || [], currentTime = now() / 1000, count = 0, i, hour;
      if (icon && icon.getAttribute('data-icon') !== kind.icon) {
        icon.innerHTML = '<svg class="remote-weather-glyph" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><use xlink:href="#i-' + kind.icon + '"></use></svg>';
        attribute(icon, 'data-icon', kind.icon);
      }
      text('remote-temperature', Math.round(current.temp) + '°');
      text('remote-weather-summary', kind.label);
      if (number(current.feels)) details.push('Feels ' + current.feels.toFixed(0) + '°');
      if (number(current.wind)) details.push('Wind ' + current.wind.toFixed(1) + 'm/s');
      text('remote-weather-detail', details.join(' · '));
      text('remote-location', weather.place || 'Seoul');
      for (i = 0; i < hours.length; i++) {
        hour = hours[i];
        if (!hour || !number(hour.t) || hour.t < currentTime + 1800 || !number(hour.temp)) continue;
        if (count === 0 || localDate(hour.t * 1000).getUTCHours() % 3 === 0) {
          forecast.push(clockTime(localDate(hour.t * 1000)) + ' ' + Math.round(hour.temp) + '°');
          count++;
          if (count === 3) break;
        }
      }
      if (number(weather.updated) && currentTime - weather.updated > 1800) forecast.push('Last forecast');
      text('remote-weather-next', forecast.join(' · '));
      attribute($('remote-weather'), 'title', Math.round(current.temp) + '° ' + kind.label);
    } else if (!dashboardSeen) {
      text('remote-temperature', '—°'); text('remote-weather-summary', 'Unavailable');
      text('remote-weather-detail', ''); text('remote-weather-next', '');
    }
  }
  function pollDashboard() {
    if (dashboardBusy) return;
    dashboardBusy = true;
    var started = Date.now();
    request('GET', '/api/state?_=' + started, null, '', function (error, data) {
      dashboardBusy = false;
      if (error) { if (!dashboardSeen) { text('remote-temperature', '—°'); text('remote-weather-summary', 'Unavailable'); } return; }
      if (number(data.now)) clockOffset = data.now * 1000 - (started + Date.now()) / 2;
      if (number(data.utcOffset) && Math.abs(data.utcOffset) <= 86400) utcOffset = data.utcOffset;
      if (window.MPReminders && number(data.now)) window.MPReminders.setClock(data.now, utcOffset);
      updateClock(); updateWeather(data); dashboardSeen = true;
    });
  }
  function eventDay(event) {
    var start = localDate(event.start * 1000), today = localDate(now());
    var tomorrow = localDate(now() + 86400000), day;
    if (dayKey(start) === dayKey(today)) day = 'Today';
    else if (dayKey(start) === dayKey(tomorrow)) day = 'Tomorrow';
    else day = weekdays[start.getUTCDay()] + ', ' + months[start.getUTCMonth()] + ' ' + start.getUTCDate();
    return day;
  }
  function meetingService(value) {
    if (typeof value !== 'string') return '';
    var match = /^https:\/\/([^\/?#]+)(?:[\/?#]|$)/i.exec(value), host;
    if (!match || match[1].indexOf('@') >= 0) return '';
    host = match[1].toLowerCase().replace(/:443$/, '');
    function domain(name) { return host === name || host.slice(-(name.length + 1)) === '.' + name; }
    if (domain('zoom.us') || domain('zoom.com')) return 'Zoom';
    if (host === 'meet.google.com') return 'Google Meet';
    if (host === 'teams.microsoft.com' || host === 'teams.live.com' || host === 'teams.cloud.microsoft') return 'Microsoft Teams';
    if (domain('webex.com')) return 'Webex';
    return '';
  }
  function eventDetail(event) {
    var location = typeof event.location === 'string' ? event.location.replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '') : '';
    var service = meetingService(event.meetingURL), locationService = meetingService(location);
    if (locationService && /^https:\/\/\S+$/i.test(location)) { service = service || locationService; location = ''; }
    if (service && location.toLowerCase() === service.toLowerCase()) location = '';
    return service && location ? service + ' · ' + location : service || location;
  }
  function nextFutureEvent(calendar) {
    var candidate = calendar.nextUpcomingEvent, list = calendar.upcomingEvents || [], current = now() / 1000, i, event;
    if (candidate && number(candidate.start) && (candidate.start > current || candidate.allDay && number(candidate.end) && candidate.end > current)) return candidate;
    candidate = null;
    for (i = 0; i < list.length; i++) {
      event = list[i];
      if (event && number(event.start) && event.start > current && (!candidate || event.start < candidate.start)) candidate = event;
    }
    if (!candidate && calendar.nextEvent && number(calendar.nextEvent.start) && calendar.nextEvent.start > current) candidate = calendar.nextEvent;
    return candidate;
  }
  function renderCalendar(calendar, serverNow) {
    calendarData = calendar;
    window.MPDeskCalendar = calendar;
    if (window.MPDeskRefreshToday) window.MPDeskRefreshToday(calendar);
    if (window.MPReminders) window.MPReminders.setCalendar(calendar, serverNow, utcOffset);
    var permission = calendar.permission, event = nextFutureEvent(calendar);
    var needsPermission = permission === 'required', hasEvent = permission === 'granted' && !!event;
    var day = hasEvent ? eventDay(event) : '', time = hasEvent ? (event.allDay ? 'All day' : clockTime(localDate(event.start * 1000))) : '';
    var detail = hasEvent ? eventDetail(event) : '';
    hide('remote-calendar-authorize', !needsPermission); hide('remote-event-row', needsPermission);
    text('remote-event-day', day); hide('remote-event-day', !hasEvent);
    text('remote-event-time', time); hide('remote-event-time', !hasEvent);
    attribute($('remote-event-time'), 'data-all-day', hasEvent && event.allDay ? 'true' : 'false');
    attribute($('remote-event-time'), 'datetime', hasEvent ? new Date(event.start * 1000).toISOString() : '');
    attribute($('remote-event-time'), 'title', hasEvent ? day + ', ' + time : '');
    text('remote-event-detail', detail); hide('remote-event-detail', !detail);
    attribute($('remote-event-detail'), 'title', detail);
    if (permission === 'granted') {
      if (event) text('remote-event', event.title || 'Untitled event');
      else text('remote-event', 'No upcoming events in the next 7 days');
    } else if (permission === 'requesting') text('remote-event', 'Allow Calendar access on MP');
    else if (permission === 'denied') text('remote-event', 'Calendar access is off in MP Privacy settings');
    else if (permission === 'restricted') text('remote-event', 'Calendar access is restricted on MP');
    else if (!needsPermission) text('remote-event', 'Calendar unavailable on MP');
    attribute($('remote-event'), 'title', $('remote-event').textContent);
  }
  function scheduleCalendar(delay) {
    if (calendarRetry !== null) clearTimeout(calendarRetry);
    calendarRetry = setTimeout(function () { calendarRetry = null; pollCalendar(); }, delay);
  }
  function pollCalendar() {
    if (calendarBusy || authorizationBusy) return;
    var token = readToken();
    if (!token) {
      if (!calendarData) { text('remote-event', 'Connecting calendar…'); scheduleCalendar(5000); }
      return;
    }
    calendarBusy = true;
    var revision = calendarRevision;
    request('GET', '/api/control/context?_=' + Date.now(), null, token, function (error, data, status) {
      calendarBusy = false;
      if (revision !== calendarRevision) return;
      if (error) {
        if (data && data.calendar && data.calendar.permission === 'unavailable') renderCalendar(data.calendar, data.now);
        else if (!calendarData) text('remote-event', status === 401 ? 'Connecting calendar…' : 'Calendar unavailable on MP');
        if (status === 401) scheduleCalendar(5000);
        return;
      }
      if (data.calendar) renderCalendar(data.calendar, data.now);
      if (data.calendar && data.calendar.permission === 'requesting' && Date.now() < approvalUntil) scheduleCalendar(2000);
    });
  }
  $('remote-calendar-authorize').addEventListener('click', function () {
    if (authorizationBusy) return;
    var token = readToken();
    if (!token) { pollCalendar(); return; }
    calendarRevision++; authorizationBusy = true;
    $('remote-calendar-authorize').disabled = true;
    request('POST', '/api/control/action', { action: 'calendar.authorize' }, token, function (error, data) {
      authorizationBusy = false; $('remote-calendar-authorize').disabled = false;
      if (error) {
        hide('remote-calendar-authorize', false); hide('remote-event-row', true);
        attribute($('remote-calendar-authorize'), 'title', error); return;
      }
      attribute($('remote-calendar-authorize'), 'title', 'Allow Calendar access on MP');
      approvalUntil = Date.now() + 60000;
      if (data.calendar) renderCalendar(data.calendar, data.now);
      scheduleCalendar(2000);
    });
  });
  updateClock(); pollDashboard(); pollCalendar();
  setInterval(updateClock, 1000);
  setInterval(function () { pollDashboard(); pollCalendar(); }, 60000);
  function resume() { if (!document.hidden && !document.webkitHidden) { updateClock(); pollDashboard(); pollCalendar(); } }
  document.addEventListener('visibilitychange', resume);
  document.addEventListener('webkitvisibilitychange', resume);
  window.addEventListener('pageshow', resume);
}());
