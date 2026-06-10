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

// Token re-binding: the chassis restyles existing components by re-binding
// the --ds-* custom properties inside the .console scope.
assert(/\.console\s*\{[^}]*--ds-canvas:/s.test(css), 'console.css must re-bind --ds-canvas inside .console scope');
assert(/--ds-ink:\s*#e/i.test(css), 'console ink must be a light value (dark ground)');
assert(css.includes('--ds-line:'), 'console.css must re-bind the hairline token');

// Hairline tiling, not cards: shadows and rounded separators are CRM grammar.
assert(!/box-shadow:\s*(?!\s*none)/.test(css), 'console.css must not cast shadows (hairline tiling only)');

// Chassis regions exist as named grid areas.
for (const area of ['tree', 'viewport', 'inspector', 'conductor', 'bottombar']) {
  assert(css.includes(`grid-area: ${area}`), `console.css must define grid-area: ${area}`);
}
assert(css.includes('grid-template-areas'), 'chassis must be a named-area CSS grid');

// Bottom strips are part of the instrument signal (no top chrome).
assert(css.includes('.console-modes'), 'console.css must style the bottom mode strip');
assert(css.includes('.console-status'), 'console.css must style the bottom status strip');

// CJK floor: no font-size below 13px except the documented Latin-only
// micro-label class (.console-micro) and mono numerics (.console-mono-9/10).
const tooSmall = [...css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)]
  .map((m) => parseFloat(m[1]))
  .filter((v) => v < 13);
const allowed = [...css.matchAll(/\.console-(?:micro|mono-\d+)[^}]*font-size:\s*(\d+(?:\.\d+)?)px/gs)]
  .map((m) => parseFloat(m[1]));
assert(
  tooSmall.length === allowed.length,
  `CJK floor: ${tooSmall.length - allowed.length} sub-13px font-size rule(s) outside .console-micro/.console-mono-* — Chinese labels must stay >=13px`
);

console.log('Console design audit passed');
