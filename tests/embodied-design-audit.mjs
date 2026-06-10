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
assert(html.includes('embodied-workflow-panel'), 'segments rail should expose a compact workflow state panel');
assert(html.includes('id="workflow-active-skill"'), 'workflow panel should show the active skill');
assert(html.includes('id="workflow-segment-state"'), 'workflow panel should show whether a segment is open');
assert(html.includes('id="workflow-save-state"'), 'workflow panel should show save/sync state');
assert(html.includes('id="storage-mode-badge"'), 'UI should show whether storage is backend sync or local demo mode');
assert(html.includes('embodied-video-frame'), 'video player should use a dedicated, inspectable player frame');
assert(html.includes('embodied-primary-controls'), 'video controls should put play and timecode in a primary control row');
assert(html.includes('embodied-secondary-controls'), 'video controls should put frame/rate tools in a secondary control row');
assert(html.includes('embodied-marker-actions'), 'video controls should keep mark actions in a dedicated right-aligned group');
assert(html.includes('timeline-review-shell'), 'timeline should use a structured review shell');
assert(html.includes('timeline-track-row'), 'timeline should render separate labeled tracks');
assert(html.includes('timeline-track-label'), 'timeline tracks should have persistent left-side labels');
assert(html.includes('timeline-legend'), 'timeline should expose a compact legend instead of raw explanatory copy');
assert(html.includes('data-timeline-focus="reference"'), 'reference legend chip should be a wired control, not a dead button');
assert(html.includes('data-timeline-focus="user"'), 'user-annotation legend chip should be a wired control, not a dead button');
assert(html.includes('data-timeline-focus="thumbs"'), 'thumbnail legend chip should be a wired control, not a dead button');
assert(html.includes('data-timeline-focus="gripper"'), 'gripper legend chip should be a wired control, not a dead button');
assert(/<button[^>]*data-timeline-focus="reference"/.test(html), 'timeline legend controls should use real buttons');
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
assert(css.includes('.embodied-workflow-panel'), 'embodied CSS should style the workflow panel');
assert(css.includes('.embodied-workflow-metric'), 'embodied CSS should style workflow metrics');
assert(css.includes('.embodied-storage-badge'), 'embodied CSS should style the storage-mode badge');
assert(css.includes('.embodied-video-frame'), 'embodied CSS should style the video frame as a first-class player');
assert(css.includes('.embodied-primary-controls'), 'embodied CSS should align the primary playback row');
assert(css.includes('.embodied-secondary-controls'), 'embodied CSS should align the secondary tool row');
assert(css.includes('.embodied-marker-actions'), 'embodied CSS should align mark actions predictably');
assert(css.includes('.timeline-review-shell'), 'embodied CSS should style the timeline review shell');
assert(css.includes('.timeline-track-row'), 'embodied CSS should style timeline track rows');
assert(css.includes('.timeline-track-label'), 'embodied CSS should keep track labels aligned');
assert(css.includes('.timeline-legend'), 'embodied CSS should style the timeline legend');
assert(css.includes('.timeline-legend button'), 'timeline legend buttons should have explicit button styling');
assert(css.includes('.timeline-track-row.timeline-track-focused'), 'focused timeline tracks should have a visible highlight');
assert(css.includes('.embodied-video-state'), 'embodied CSS should style loading/error overlays');
assert(css.includes('.embodied-video-state.hidden'), 'video overlay states must respect the hidden class');
assert(css.includes('.embodied-video-meta'), 'embodied CSS should style source diagnostics');
assert(js.includes("empty-mark-start") && js.includes("toggleSegment()"), 'empty primary action should be wired to the segment marker logic');
assert(js.includes("empty-open-shortcuts") && js.includes("help-overlay"), 'empty shortcut action should open the existing shortcut panel');
assert(js.includes('setStorageMode'), 'embodied JS should expose backend/local storage mode status');
assert(js.includes('saveSegmentsLocal'), 'embodied JS should save locally when backend is unavailable');
assert(js.includes('loadSegmentsLocal'), 'embodied JS should load local demo segments when backend is unavailable');
assert(js.includes('function markLocalPendingSync'), 'backend fallback saves should persist a pending-sync marker');
assert(js.includes('function clearLocalPendingSync'), 'backend saves should clear the local pending-sync marker after a successful POST');
assert(/catch \(e\) \{[\s\S]*saveSegmentsLocal\(segments, annotator_id\);[\s\S]*markLocalPendingSync\(annotator_id/.test(js), 'backend save fallback should mark local data as pending sync before the UI is cleaned');
assert(/const localPendingSync = hasLocalPendingSync\(annotator_id\);[\s\S]*if \(localPendingSync\)/.test(js), 'loadExisting should check pending local fallback saves even when the backend responds');
assert(/if \(localPendingSync\) \{[\s\S]*setDirty\(true\);[\s\S]*scheduleAutoSave\(0\)/.test(js), 'pending local fallback saves should stay visible as unsynced and retry backend sync after reload');
assert(js.includes('updateWorkflowPanel'), 'embodied JS should keep the right-rail workflow panel in sync');
assert(js.includes('bindTimelineLegendControls'), 'timeline legend controls should be wired by JS');
assert(js.includes('timeline-track-focused'), 'timeline legend controls should visibly focus the selected track');
assert(js.includes('focusUserAnnotationWorkflow'), 'user-annotation legend control should focus the marking workflow, not just the row');
assert(js.includes('timeline-focus-pulse'), 'user-annotation legend control should visibly direct attention to the mark action');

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
assert(/<div id="palette"[^>]*role="group"/.test(html), 'palette container should use role="group" (multi-select toggle, not radiogroup)');
assert(!/<div id="palette"[^>]*role="radiogroup"/.test(html), 'palette container should not use role="radiogroup"');
assert(js.includes("setAttribute('aria-pressed'"), 'palette pills should use aria-pressed for toggle state');
assert(!js.includes("setAttribute('aria-checked'"), 'palette pills should not use aria-checked (that is for radio/checkbox roles)');
assert(js.includes('setVideoPlayerState'), 'embodied JS should manage explicit player states');
assert(js.includes('handleVideoLoadError'), 'embodied JS should handle video load errors with recovery UI');
assert(js.includes('retryVideoLoad'), 'embodied JS should wire the retry control');
assert(js.includes('safePlayVideo'), 'embodied JS should catch browser play() failures instead of leaving controls stale');
assert(js.includes('syncPlayButton'), 'embodied JS should keep the play button synchronized with video play/pause events');
assert(js.includes('function enterSegmentQALoop'), 'segment commit should use a dedicated QA-loop transition helper');
assert(/function enterSegmentQALoop[\s\S]*jklK\(\);[\s\S]*setLoop\(true\)/.test(js), 'segment QA loop transition should stop JKL reverse shuttle before enabling loop playback');
assert(/function commitSegment[\s\S]*enterSegmentQALoop\(seg\)/.test(js), 'committing a segment should enter the QA loop through the playback-safe helper');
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

// --- Episode source wiring (?dataset=&episode= -> backend bundle route) ---
// WHY: the labeler must label the episode named in the URL — falling back to
// the demo clip under a recorded URL would attach annotations to the wrong video.
assert(html.includes('name="api-base"'), 'embodied.html should carry the api-base meta tag (deploy-time API origin override)');
assert(js.includes("meta[name=\"api-base\"]"), 'API_BASE should be read from the api-base meta tag, not only hardcoded');
assert(!/const API_BASE = 'http[^']*';\s*\n/.test(js) || js.includes('meta[name="api-base"]'), 'hardcoded API_BASE must keep the meta-tag override');
assert(js.includes("get('dataset')"), 'embodied JS should read the ?dataset= query param');
assert(js.includes('/episodes/${EPISODE_INDEX}'), 'non-demo sources should fetch the episode bundle route');
assert(/IS_DEMO_SOURCE \? 'demo_episode'/.test(js), 'demo must keep its historical episode_id so saved annotations stay attached');
// WHY: backend routes.py _has_annotations joins _data_root()/f"{dataset_id}_ep{episode_index}".
// If either side changes this template, POST/GET /segments still round-trip
// (both use the frontend's free-text id), so nothing errors — the only symptom
// is has_annotations lying False forever. Pin the exact derivation.
assert(js.includes(': `${DATASET_ID}_ep${EPISODE_INDEX}`'), 'non-demo EPISODE_ID derivation must stay {dataset}_ep{index} — backend _has_annotations depends on it');
assert(js.includes("querySelector('source')?.removeAttribute('src')"), 'non-demo startup must cancel the demo <source> so a failed bundle fetch cannot leave the wrong video labeled as ready');
assert(html.includes('id="episode-picker"'), 'header should expose the episode picker select');
assert(js.includes('initEpisodePicker'), 'embodied JS should populate the episode picker from the dataset registry');

// --- Injection hygiene: schema-sourced values are data, not markup ---
// WHY: skill ids/colors come from fetched JSON; unescaped interpolation into
// innerHTML/style is an XSS hole the moment schemas come from the backend.
assert(js.includes('function escapeHtml'), 'embodied JS should define escapeHtml for schema-sourced interpolations');
assert(js.includes('function safeCssColor'), 'embodied JS should validate schema-sourced CSS colors');
assert(!/innerHTML[\s\S]{0,200}\$\{skill\.id\}/.test(js), 'skill.id must not reach innerHTML unescaped');
assert(!/style="color:\$\{skill\.color\}/.test(js), 'skill.color must not reach a style attribute unvalidated');

// --- Long-episode robustness ---
// WHY: Math.min(...arr) overflows the engine argument limit on recorded
// episodes (>~65k proprio samples) — the gripper plot must use a reduce loop.
assert(!js.includes('Math.min(...'), 'gripper min/max must not spread the proprio array into Math.min');
assert(!js.includes('Math.max(...'), 'gripper min/max must not spread the proprio array into Math.max');

console.log('Embodied design audit passed');
