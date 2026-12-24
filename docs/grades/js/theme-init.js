(function () {
  'use strict';
  try {
    var params = new URLSearchParams(window.location.search);
    var rawId = (params.get('id') || '').trim();
    var validId = /^AKfycb[A-Za-z0-9_-]{20,120}$/.test(rawId) ? rawId : 'AKfycbyuyadzDD7nBlKZDlDmvFMUzGVFn6hhkRMZ0ycSmeKkNRzUaL5g4r-Sr7uC2KwzmtPmZg';
    var key = 'cvsu_grade_showcase:' + validId + ':theme';
    var saved = localStorage.getItem(key);
    var theme = (saved === 'light' || saved === 'dark')
      ? saved
      : (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
    document.documentElement.setAttribute('data-theme', theme);
  } catch (e) {}
})();
