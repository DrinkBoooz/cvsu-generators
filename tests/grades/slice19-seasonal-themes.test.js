'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');

function run() {
  const css = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'input.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'js', 'app.js'), 'utf8');
  const swJs = fs.readFileSync(path.join(ROOT, 'docs', 'grades', 'sw.js'), 'utf8');
  const cfgJs = fs.readFileSync(path.join(ROOT, 'apps_script', 'grades', '00_Config.js'), 'utf8');

  const seasons = ['christmas', 'newyear', 'valentines', 'graduation', 'halloween'];

  // 1. Every seasonal theme must define full banner, border, and canvas display rules in docs/input.css
  for (const s of seasons) {
    const blockRe = new RegExp('body\\[data-event="' + s + '"\\]\\s*\\{([\\s\\S]*?)\\}');
    const m = css.match(blockRe);
    assert(m, `docs/input.css missing theme block for ${s}`);
    assert(/--event-banner-bg:/.test(m[1]), `${s} theme must define --event-banner-bg`);
    assert(/--event-border:/.test(m[1]), `${s} theme must define --event-border`);
    assert(
      new RegExp('body\\[data-event="' + s + '"\\]\\.effects-on\\s+#snowCanvas').test(css),
      `${s} theme must display #snowCanvas when effects-on`
    );
  }
  assert(/body\[data-event\]:not\(\[data-event="none"\]\)\s+header/.test(css), 'Seasonal header accent border rule must exist');

  // 2. docs/js/app.js must define all 5 falling shapes + labels + previewTheme override
  const expectedShapes = [
    ['christmas', 'Snow', 'snow'],
    ['newyear', 'Sparkles', 'sparkle'],
    ['valentines', 'Petals', 'petal'],
    ['graduation', 'Confetti', 'confetti'],
    ['halloween', 'Leaves', 'leaf']
  ];
  for (const [key, label, shape] of expectedShapes) {
    assert(
      new RegExp(key + ':\\s*\\{\\s*label:\\s*\'' + label + '\',\\s*shape:\\s*\'' + shape + '\'\\s*\\}').test(appJs),
      `SEASONAL_EFFECT_META must configure ${key} (${label} / ${shape})`
    );
  }
  assert(/previewTheme/.test(appJs), 'app.js must support ?previewTheme= query preview');
  assert(/function startSeasonalEffects\b/.test(appJs), 'app.js must define startSeasonalEffects');
  assert(/function stopSeasonalEffects\b/.test(appJs), 'app.js must define stopSeasonalEffects');

  // 3. Version alignment (v2.7+)
  assert(/cvsu-grade-portal-shell-v2\.(?:[7-9]|\d{2,})\.\d+/.test(swJs), 'docs/sw.js SHELL_CACHE must be v2.7+');
  assert(/APP_VERSION:\s*'2\.(?:[7-9]|\d{2,})\.\d+'/.test(cfgJs), '00_Config.js APP_VERSION must be 2.7+');

  console.log('Slice 19 (5 seasonal themes & falling canvas effects) tests PASSED.');
}

run();
