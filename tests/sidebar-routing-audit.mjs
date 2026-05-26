import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const html = readFileSync(resolve('index.html'), 'utf8');

assert.match(
  html,
  /const\s+sidebarItems\s*=\s*document\.querySelectorAll\('\.sidebar-item\[data-section\]'\)/,
  'sidebar route handlers should bind only real hash routes, not external sidebar links',
);
assert.match(
  html,
  /function\s+isValidSectionRoute\s*\(/,
  'routing should validate section hashes before showing a section',
);
assert.match(
  html,
  /function\s+getSectionRouteFromHash\s*\(/,
  'routing should normalize the initial browser hash into a known route',
);
assert.match(
  html,
  /window\.addEventListener\('hashchange',\s*syncSectionFromHash\)/,
  'routing should resync the active section when the URL hash changes',
);
assert.match(
  html,
  /syncSectionFromHash\(\);\s*renderMarketplaceTasks\(\);/s,
  'initial render should use the current hash route before rendering page-specific content',
);
assert.match(
  html,
  /<a href="embodied\.html" class="sidebar-item" aria-label="嵌入式 AI 标注">/,
  'embedded AI sidebar link should remain a normal external page link without data-section',
);
assert.equal(
  /const\s+initialSection\s*=\s*window\.location\.hash\.replace\('#',\s*''\)\s*\|\|\s*'dashboard';\s*showSection\(initialSection\);/.test(html),
  false,
  'old one-shot initial hash setup should be replaced with a reusable hash sync function',
);
