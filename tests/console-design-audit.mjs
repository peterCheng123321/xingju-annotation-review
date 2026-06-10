import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// ---------------------------------------------------------------------------
// WHY this audit exists: the owner rejected the CRM frame (top logo bar, route
// sidebar, card grid). These assertions pin the *structural* claims of the
// Mission Console spec so a future edit can't quietly reintroduce the frame.
// ---------------------------------------------------------------------------

const css = read('assets/console/console.css');
// Strip comments so a note like "was: box-shadow: …" can't false-fail audits.
const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');

// Token re-binding: the chassis restyles existing components by re-binding
// the --ds-* custom properties inside the .console scope.
assert(/\.console\s*\{[^}]*--ds-canvas:/s.test(css), 'console.css must re-bind --ds-canvas inside .console scope');
assert(/--ds-ink:\s*#e[0-9a-f]{2,5}/i.test(css), 'console ink must be a light value (dark ground)');
assert(css.includes('--ds-line:'), 'console.css must re-bind the hairline token');

// Hairline tiling, not cards: shadows and rounded separators are CRM grammar.
assert(!/box-shadow:\s*(?!\s*none)/.test(cssNoComments), 'console.css must not cast shadows (hairline tiling only)');

// Chassis regions exist as named grid areas.
for (const area of ['tree', 'viewport', 'inspector', 'conductor', 'bottombar']) {
  assert(css.includes(`grid-area: ${area}`), `console.css must define grid-area: ${area}`);
}
assert(css.includes('grid-template-areas'), 'chassis must be a named-area CSS grid');

// Bottom strips are part of the instrument signal (no top chrome).
assert(css.includes('.console-modes'), 'console.css must style the bottom mode strip');
assert(css.includes('.console-status'), 'console.css must style the bottom status strip');

// CJK floor: no font-size below 13px except the documented Latin-only
// micro-label class (.console-micro) and mono numerics (.console-mono-*).
// Per-rule attribution (not count-matching): each sub-13px declaration must
// live in a rule whose selector carries an exempted class.
const cjkViolations = [...cssNoComments.matchAll(/([^{}]+)\{([^}]*)\}/gs)]
  .flatMap(([, selector, body]) =>
    [...body.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)]
      .map((m) => parseFloat(m[1]))
      .filter((v) => v < 13)
      .map((v) => ({ selector: selector.trim(), v }))
  )
  .filter(({ selector }) => !/\.console-(?:micro|mono-\d+)/.test(selector));
assert(
  cjkViolations.length === 0,
  `CJK floor: sub-13px font-size outside .console-micro/.console-mono-*: ${cjkViolations.map((x) => `${x.selector} (${x.v}px)`).join(', ')}`
);

const consoleJs = read('assets/console/console.js');
assert(consoleJs.includes('export function initCmdk'), 'console.js must export the palette factory');
assert(consoleJs.includes('export function renderTree'), 'console.js must export the tree renderer');
// Palette is keyboard-first but must stay mouse-discoverable (click items work).
assert(consoleJs.includes("addEventListener('click'"), 'palette items must be clickable');

const labelerHtml = read('embodied.html');
assert(labelerHtml.includes('assets/console/embodied-console.js'), 'labeler must load its console wiring module');

const glue = read('assets/console/embodied-console.js');
assert(glue.includes("from './console.js'"), 'labeler wiring must reuse the shared console module');
assert(glue.includes('/api/embodied/datasets'), 'episode tree must come from the dataset registry');

// WHY: these two files are the exact injection surface for registry-sourced
// strings (task names, dataset labels) — pin the textContent-only discipline.
assert(!consoleJs.includes('.innerHTML'), 'console.js must not use innerHTML (XSS guard)');
assert(!glue.includes('.innerHTML'), 'embodied-console.js must not use innerHTML (XSS guard)');

const ops = read('ops.html');
assert(!/<header class="app-header/.test(ops), 'ops console must not have a top app header');
assert(/<body[^>]*class="[^"]*console/.test(ops), 'ops page must opt into the console scope');
assert(ops.includes('class="console-chassis"'), 'ops page must use the chassis grid');
assert(ops.includes('id="pipeline-diagram"'), 'ops viewport must carry the transit-line pipeline diagram');
assert(ops.includes('id="event-log"'), 'ops left rail must carry the live event log');
assert(ops.includes('id="ops-inspector"'), 'ops must have a selection-driven inspector');
assert(ops.includes('embodied.html'), 'ops mode strip must link to the labeler');
const opsJs = read('assets/console/ops.js');
assert(opsJs.includes("from './console.js'"), 'ops must reuse the shared console module');
assert(opsJs.includes('MOCK'), 'ops data is in-page mock data — no backend writes');

console.log('Console design audit passed');
