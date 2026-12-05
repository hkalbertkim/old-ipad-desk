/* MP Remote theme: Safari 9 compatible; loaded before CSS to prevent a flash. */
(function () {
  'use strict';
  var STORAGE_KEY = 'mp-remote.theme.v1';
  var root = document.documentElement;
  var theme = 'light', button = null, initialized = false;

  function normalize(value) { return value === 'light' ? 'light' : 'dark'; }
  function attribute(element, name, value) {
    if (element.getAttribute(name) !== value) element.setAttribute(name, value);
  }
  function apply(value, save) {
    theme = normalize(value);
    attribute(root, 'data-theme', theme);
    if (button) {
      attribute(button, 'aria-pressed', theme === 'dark' ? 'true' : 'false');
      attribute(button, 'title', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
      attribute(button, 'aria-label', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
      button.textContent = theme === 'dark' ? '☀' : '☾';
    }
    if (save) {
      try { window.localStorage.setItem(STORAGE_KEY, theme); } catch (error) {}
    }
  }
  try { theme = normalize(window.localStorage.getItem(STORAGE_KEY)); } catch (error) { theme = 'light'; }
  apply(theme, false);

  function initialize() {
    if (initialized) return;
    button = document.getElementById('theme-toggle');
    if (!button) return;
    initialized = true;
    apply(theme, false);
    button.addEventListener('click', function () { apply(theme === 'dark' ? 'light' : 'dark', true); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize);
  else initialize();

  window.addEventListener('storage', function (event) {
    if (event.key === STORAGE_KEY || event.key === null) apply(event.newValue, false);
  });
  document.addEventListener('keydown', function (event) {
    if (event.keyCode === 9 || event.keyCode === 13 || event.keyCode === 32 || event.keyCode >= 37 && event.keyCode <= 40) attribute(root, 'data-input', 'keyboard');
  });
  document.addEventListener('mousedown', function () { attribute(root, 'data-input', 'pointer'); });
  document.addEventListener('touchstart', function () { attribute(root, 'data-input', 'pointer'); });
}());
