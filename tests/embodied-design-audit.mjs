import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const htmlPath = path.join(root, 'embodied.html');
const cssPath = path.join(root, 'assets/embodied/embodied.css');
const jsPath = path.join(root, 'assets/embodied/embodied.js');
const schemaPath = path.join(root, 'assets/embodied/label_schemas.json');

const html = fs.readFileSync(htmlPath, 'utf8');
const css = fs.readFileSync(cssPath, 'utf8');
const js = fs.readFileSync(jsPath, 'utf8');
const schemas = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function getClassFor(selectorRegex, label) {
  const match = html.match(selectorRegex);
  assert(match, `${label} was not found`);
  return match[1];
}

const bodyClass = getClassFor(/<body[^>]*class="([^"]*)"/, 'body class');
assert(bodyClass.includes('embodied-page'), 'embodied page should use the CRM-aligned page class');
assert(!bodyClass.includes('bg-dark text-light'), 'embodied page should not use the old isolated dark body theme');

const headerClass = getClassFor(/<header[^>]*class="([^"]*)"/, 'header class');
assert(headerClass.includes('app-header'), 'header should reuse the CRM app-header pattern');
assert(headerClass.includes('embodied-app-header'), 'header should have the embodied CRM alignment class');
assert(html.includes('brand-logo-svg'), 'header should use the same coded SVG brand mark as the CRM');

const mainClass = getClassFor(/<main[^>]*class="([^"]*)"/, 'main class');
assert(mainClass.includes('embodied-main'), 'main should use the CRM-aligned embodied grid');

for (const [id, requiredClass] of [
  ['video-section', 'embodied-video-card'],
  ['palette-section', 'embodied-palette-card'],
  ['timeline-section', 'embodied-timeline-card'],
  ['segments-section', 'embodied-segments-card'],
]) {
  const className = getClassFor(new RegExp(`<section id="${id}"[^>]*class="([^"]*)"`), `${id} class`);
  assert(className.includes('embodied-card'), `${id} should use the shared embodied card style`);
  assert(className.includes(requiredClass), `${id} should use ${requiredClass}`);
  assert(!className.includes('bg-zinc-900'), `${id} should not carry the old dark card shell`);
}

assert(html.includes('embodied-helpbar'), 'page should convert the raw shortcut strip into a CRM help bar');
assert(html.includes('embodied-savebar'), 'page should use a dedicated save bar rather than a loose footer row');
assert(html.includes('embodied-empty-segments'), 'empty segment state should have a designed workflow container');
assert(html.includes('embodied-video-frame'), 'video player should use a dedicated, inspectable player frame');
assert(html.includes('embodied-primary-controls'), 'video controls should put play and timecode in a primary control row');
assert(html.includes('embodied-secondary-controls'), 'video controls should put frame/rate tools in a secondary control row');
assert(html.includes('embodied-marker-actions'), 'video controls should keep mark actions in a dedicated right-aligned group');
assert(html.includes('timeline-review-shell'), 'timeline should use a structured review shell');
assert(html.includes('timeline-track-row'), 'timeline should render separate labeled tracks');
assert(html.includes('timeline-track-label'), 'timeline tracks should have persistent left-side labels');
assert(html.includes('timeline-legend'), 'timeline should expose a compact legend instead of raw explanatory copy');
assert(!html.includes('this is what the trained annotator produced'), 'timeline should remove old demo-style English reference copy');
assert(!html.includes('Gold Reference'), 'timeline should not expose old Gold Reference wording');
assert(html.includes('id="video-loading"'), 'video player should expose a loading state instead of a blank frame');
assert(html.includes('id="video-retry"'), 'video player error state should have a wired retry action');
assert(html.includes('id="video-source-status"'), 'video player should show the active source/diagnostic status');
assert(html.includes('data-video-src="assets/embodied/demo_episode.mp4"'), 'video source should be declared on the video for JS recovery');
assert(html.includes('data-action="empty-mark-start"'), 'empty segment state should expose a wired primary start action');
assert(html.includes('data-action="empty-open-shortcuts"'), 'empty segment state should expose a real shortcut-help action');
assert(css.includes('.embodied-empty-segments'), 'embodied CSS should style the empty segment workflow state');
assert(css.includes('.embodied-empty-action'), 'embodied CSS should style the empty segment primary action');
assert(css.includes('.embodied-video-frame'), 'embodied CSS should style the video frame as a first-class player');
assert(css.includes('.embodied-primary-controls'), 'embodied CSS should align the primary playback row');
assert(css.includes('.embodied-secondary-controls'), 'embodied CSS should align the secondary tool row');
assert(css.includes('.embodied-marker-actions'), 'embodied CSS should align mark actions predictably');
assert(css.includes('.timeline-review-shell'), 'embodied CSS should style the timeline review shell');
assert(css.includes('.timeline-track-row'), 'embodied CSS should style timeline track rows');
assert(css.includes('.timeline-track-label'), 'embodied CSS should keep track labels aligned');
assert(css.includes('.timeline-legend'), 'embodied CSS should style the timeline legend');
assert(css.includes('.embodied-video-state'), 'embodied CSS should style loading/error overlays');
assert(css.includes('.embodied-video-state.hidden'), 'video overlay states must respect the hidden class');
assert(css.includes('.embodied-video-meta'), 'embodied CSS should style source diagnostics');
assert(js.includes("empty-mark-start") && js.includes("toggleSegment()"), 'empty primary action should be wired to the segment marker logic');
assert(js.includes("empty-open-shortcuts") && js.includes("help-overlay"), 'empty shortcut action should open the existing shortcut panel');

assert(Array.isArray(schemas.schemas), 'label_schemas.json should expose a schemas array');
assert(schemas.schemas.length >= 3, 'embodied annotator should ship with multiple selectable label schemas');
for (const schema of schemas.schemas) {
  assert(schema.id && schema.name && Array.isArray(schema.labels), `schema ${schema.id || '<missing>'} should have id, name, and labels`);
  assert(schema.labels.length >= 3, `schema ${schema.id} should have at least three labels`);
  for (const label of schema.labels) {
    assert(label.id && label.label && label.color, `schema ${schema.id} has an incomplete label`);
  }
}
assert(html.includes('id="label-schema-select"'), 'palette should expose a label schema selector');
assert(js.includes('loadLabelSchemas'), 'embodied JS should load label schemas dynamically');
assert(!js.includes('const SKILLS = ['), 'embodied JS should not use a fixed const SKILLS taxonomy');
assert(js.includes('setVideoPlayerState'), 'embodied JS should manage explicit player states');
assert(js.includes('handleVideoLoadError'), 'embodied JS should handle video load errors with recovery UI');
assert(js.includes('retryVideoLoad'), 'embodied JS should wire the retry control');
assert(js.includes('safePlayVideo'), 'embodied JS should catch browser play() failures instead of leaving controls stale');
assert(js.includes('syncPlayButton'), 'embodied JS should keep the play button synchronized with video play/pause events');
assert(js.includes("skill.label?.split(' ')[0]"), 'timeline labels should prefer readable Chinese action labels over raw skill ids');
assert(!js.includes('const ann = localStorage.getItem'), 'reset demo handler should not keep an unused annotator id variable');
assert(!js.includes('startX: e.clientX'), 'timeline drag state should not keep an unused startX field');
assert(!js.includes('Legacy block below is now dead'), 'embodied JS should not keep stale dead-code cleanup comments');

for (const requiredCss of [
  '--ds-brand',
  '.embodied-page',
  '.embodied-main',
  '.embodied-card',
  '.embodied-helpbar',
  '.embodied-controls',
  '@media (max-width: 900px)',
]) {
  assert(css.includes(requiredCss), `embodied CSS should define ${requiredCss}`);
}

console.log('Embodied design audit passed');
