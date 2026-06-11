import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = process.cwd();
const appDir = path.join(root, 'apps', 'embodied-platform');
const htmlPath = path.join(appDir, 'index.html');
const cssPath = path.join(appDir, 'assets', 'embodied-platform.css');
const jsPath = path.join(appDir, 'assets', 'embodied-platform.js');
const annoPath = path.join(appDir, 'assets', 'annotation.js');
const manifestPath = path.join(appDir, 'assets', 'manifest.webmanifest');
const iconPath = path.join(appDir, 'assets', 'icon.svg');
const fixturePath = path.join(appDir, 'fixtures', 'demo-state.json');
const swPath = path.join(appDir, 'sw.js');

for (const [p, label] of [
  [appDir, 'apps/embodied-platform folder'],
  [htmlPath, 'index.html'],
  [cssPath, 'CSS'],
  [jsPath, 'JS'],
  [annoPath, 'annotation engine JS'],
  [manifestPath, 'PWA manifest'],
  [iconPath, 'PWA icon'],
  [fixturePath, 'demo fallback fixtures'],
  [swPath, 'service worker'],
]) {
  assert.equal(fs.existsSync(p), true, `embodied platform ${label} should exist`);
}

const html = fs.readFileSync(htmlPath, 'utf8');
const css = fs.readFileSync(cssPath, 'utf8');
const js = fs.readFileSync(jsPath, 'utf8');
const anno = fs.readFileSync(annoPath, 'utf8');
const manifest = fs.readFileSync(manifestPath, 'utf8');
const icon = fs.readFileSync(iconPath, 'utf8');
const fixture = fs.readFileSync(fixturePath, 'utf8');
const sw = fs.readFileSync(swPath, 'utf8');
const all = `${html}\n${css}\n${js}\n${manifest}\n${icon}\n${fixture}`;
const visibleCopy = `${html}\n${js}\n${manifest}\n${fixture}`;

// ---------------------------------------------------------------------------
// §1  Ten lifecycle modules — the rail NAV ids + router METAs + their renderers.
// The emerald console builds module sections in JS (ensureModule/renderActive),
// so module presence is asserted in JS (the data-module attr is set there),
// with overview/data/annotation also carrying static shells in index.html.
// ---------------------------------------------------------------------------
const MODULE_IDS = ['overview', 'data', 'annotation', 'training', 'models', 'simulation', 'deployment', 'learning', 'monitoring', 'audit', 'system'];
// The router declares all eleven lifecycle ids and each carries a META label
// (not a bare-string match — `${id}:` ties presence to the real META map).
assert.match(js, /const MODULE_IDS = \[[^\]]*'overview'[^\]]*'system'[^\]]*\]/, 'MODULE_IDS should enumerate every lifecycle module');
for (const id of MODULE_IDS) {
  assert.match(js, new RegExp(`${id}:\\s*\\['`), `META should label module '${id}'`);
}
// Each non-overview/non-annotation module reaches real content through a
// specific renderer — assert the dispatch, not a bare id string.
assert.match(js, /const LIST_MODULE_IDS = \[[^\]]*'training'[^\]]*'audit'[^\]]*\]/, 'the six list modules should share LIST_MODULE_IDS');
assert.match(js, /LIST_MODULE_IDS\.includes\(activeModule\)\)\s*\{\s*renderListModule\(activeModule\)/, 'list modules should dispatch to renderListModule');
assert.match(js, /activeModule === 'monitoring'\)\s*\{\s*renderMonitoringModule\(\)/, 'monitoring should dispatch to its renderer');
assert.match(js, /activeModule === 'system'\)\s*\{\s*renderSystemModule\(\)/, 'system should dispatch to its renderer');
// The three statically-authored module shells exist in index.html...
for (const id of ['overview', 'data', 'annotation']) {
  assert.match(html, new RegExp(`data-module="${id}"`), `${id} module shell should be authored in index.html`);
  assert.match(html, new RegExp(`id="m-${id}"`), `${id} module section id should exist`);
}
// ...and the remaining seven are injected by ensureModule, not dead scaffolds.
assert.match(js, /function ensureModule/, 'router should lazily build module sections');
assert.doesNotMatch(js, /function renderScaffold/, 'dead "coming soon" scaffold renderer should be gone — every module renders real content');
assert.doesNotMatch(js, /将在后续阶段补齐|沿用同一套设计系统与组件/, 'no "later stage" scaffold copy should remain');

// Localization: Simplified Chinese product UI, no leaked medical / English copy.
assert.match(html, /<html lang="zh-CN">/, 'embodied app should declare Simplified Chinese');
assert.match(html, /具身平台运营台/, 'product title should be Simplified Chinese');
assert.match(html, /数据集接入与片段登记/, 'data module heading should be localized');
assert.match(js, /排队中/, 'job status labels should be localized');
assert.match(js, /暂无记录/, 'empty table state should be localized');
assert.match(js, /需要签名写入权限/, 'live read-only message should be localized');
assert.doesNotMatch(all, /medical|clinical|lesion|dicom|ct scan|radiology/i, 'no medical copy in the embodied-only app');
assert.doesNotMatch(
  visibleCopy,
  /Create dataset|Save annotation|Activate model|No records yet|action failed|Dataset name is required/i,
  'major user-visible copy should be Chinese',
);

// ---------------------------------------------------------------------------
// §2  Emerald "Direction A" design system (NOT the old Azure/IBM-Plex spec).
// Asserts the real ported tokens/fonts so a revert to a different palette or
// type system fails loudly.
// ---------------------------------------------------------------------------
for (const token of ['--bg:', '--panel:', '--ink:', '--acc:', '--acc-ink:', '--acc-soft:', '--warn:', '--danger:', '--info:']) {
  assert.match(css, new RegExp(token.replace(/-/g, '\\$&')), `design token ${token} should be defined in :root`);
}
assert.match(css, /--bg:\s*#f4f4f2/, 'app background should be the warm-zinc Direction A surface');
assert.match(css, /--panel:\s*#ffffff/, 'panels should be white cards');
assert.match(css, /--ink:\s*#1c1c1f/, 'primary ink should be near-black');
assert.match(css, /--acc:\s*#10b981/, 'emerald accent should be defined');
// The old dark "Ground Control" teal-green palette and a blue rebrand must both be absent.
assert.doesNotMatch(css, /--bg:\s*#08110f|#34e0a1|#1f8f78/i, 'old dark teal palette should be gone');
assert.doesNotMatch(css, /--brand-lum:\s*#2563eb|--st-ok:\s*#2563eb/i, 'no Azure-blue rebrand tokens — Direction A is emerald');

// Geist / Geist Mono / Noto Sans SC font system (spec §design-ref).
for (const family of ['Geist:wght', 'Geist\\+Mono', 'Noto\\+Sans\\+SC']) {
  assert.match(html, new RegExp(family), `Google Fonts link should request ${family.replace(/\\\+/g, ' ')}`);
}
assert.match(css, /--font:\s*'Geist'/, 'CSS font stack should lead with Geist');
assert.match(css, /--mono:\s*'Geist Mono'/, 'CSS mono stack should use Geist Mono');
assert.match(css, /'Noto Sans SC'/, 'CSS should include Noto Sans SC for the Chinese UI');
// Geist must LEAD both stacks (a fallback like 'IBM Plex Mono' is allowed deep
// in the mono chain); Chakra Petch is from a different design and absent here.
assert.doesNotMatch(css, /--font:\s*'IBM Plex|font-family:\s*'IBM Plex/i, 'IBM Plex should not be the lead UI font — Direction A leads with Geist');
assert.doesNotMatch(css, /Chakra Petch/i, 'Chakra Petch is from a different design and should not appear');

// Semantic status tag classes emitted by the preserved tag() helper.
for (const cls of ['.tag--neutral', '.tag--info', '.tag--ok', '.tag--warn', '.tag--danger', '.tag--faint']) {
  assert.match(css, new RegExp(cls.replace(/[.-]/g, '\\$&')), `semantic tag class ${cls} should be styled`);
}
assert.match(js, /tag--\$\{token\}/, 'tag() should attach a semantic status class');
assert.match(js, /STATUS_TOKENS/, 'tag() should derive its color from the status->token map');
assert.match(js, /escapeHtml\(LABELS\[text\]/, 'tag() must keep escaping its dynamic label');
for (const [status, token] of [['running', 'info'], ['succeeded', 'ok'], ['review', 'warn'], ['failed', 'danger'], ['low', 'faint'], ['queued', 'neutral']]) {
  assert.match(js, new RegExp(`${status}:\\s*'${token}'`), `status '${status}' should map to the '${token}' token`);
}

// Console shell primitives (rail, topbar, table, modal, toast) are styled.
for (const cls of ['.rail-item', '.topbar', '.ui-table', '.table-card', '.metric', '.rowmenu', '.modal', '.toast', '.bulkbar', '.pager']) {
  assert.match(css, new RegExp(cls.replace(/[.-]/g, '\\$&')), `console primitive ${cls} should be styled`);
}
assert.match(css, /\.body\.rail-expanded\{grid-template-columns:176px 1fr\}/, 'expanded sidebar should be compact enough to avoid wide dead space');
assert.match(css, /\.body\.rail-expanded \.rail-item\{[^}]*height:33px/, 'expanded sidebar rows should use a tighter vertical rhythm');
assert.match(css, /\.body\.rail-expanded \.rail \.grp-div::after\{/, 'expanded sidebar group labels should use compact inline separators');
assert.match(css, /\.rail\{[^}]*align-self:start;[^}]*border-bottom:1px solid var\(--line\)/, 'sidebar panel should shrink to its navigation content instead of painting a tall blank column');
assert.doesNotMatch(css, /grid-template-columns:212px 1fr/, 'expanded sidebar should not revert to the old wide rail');
// Button hierarchy actually used by the emerald shell (.btn / .btn.primary / .btn.danger).
assert.match(css, /\.btn\.primary\{/, 'primary button variant should be styled');
assert.match(css, /\.btn\.danger\{/, 'danger button variant should be styled');
assert.match(css, /button:disabled|\.btn:disabled/, 'disabled controls should have explicit visual treatment');

// ---------------------------------------------------------------------------
// §3  Config-driven list renderer + state-machine wiring (Stage 2 deliverable).
// ---------------------------------------------------------------------------
assert.match(js, /const MODULES = \{/, 'a per-module descriptor map should drive the list modules');
assert.match(js, /function renderListModule/, 'one config-driven list renderer should serve the list modules');
assert.match(js, /function renderListTable/, 'the list renderer should build a sortable table from live state');
for (const collection of ['training_jobs', 'models', 'simulation_jobs', 'deployments', 'learning_queue', 'audit_events']) {
  assert.match(js, new RegExp(`collection:\\s*'${collection}'`), `descriptor for ${collection} should exist`);
}
// Job state-machine transitions mirror the backend and route through the
// preserved write machinery (commitLiveWrite/apiWrite), not a forked client.
assert.match(js, /const JOB_TRANSITIONS = \{[\s\S]*queued:\s*\['running', 'failed', 'cancelled'\]/, 'client JOB_TRANSITIONS should mirror the backend state machine');
assert.match(js, /async function transitionJob/, 'a job-transition action should exist');
assert.match(js, /\/status`, \{ status \}, 'PATCH'\)/, 'transitions should PATCH the backend /status endpoint with the target status');
assert.match(js, /async function activateModelRow/, 'a model-activate row action should exist');
assert.match(js, /\/activate`, \{\}, 'POST'\)/, 'activate should POST the backend /activate endpoint');
assert.match(js, /commitLiveWrite/, 'transitions/activate should reuse the preserved live-write+refresh helper');
// Job transitions now have an OFFLINE branch (Fix item 4): the prior live-only
// '状态流转需要连接实时后端' toast is gone — offline advances the in-memory item
// through the SAME client JOB_TRANSITIONS map. (This assertion replaces the old
// "offline transitions need the live backend" one, which item 4 deliberately
// inverts; the offline-branch detail is pinned in §11 below.)
assert.doesNotMatch(js, /状态流转需要连接实时后端/, 'transitionJob must no longer block offline (item 4 adds an offline branch)');
// Monitoring + system bespoke renderers.
assert.match(js, /function renderMonitoringModule/, 'monitoring should have a bespoke renderer');
assert.match(js, /function renderSystemModule/, 'system should have a bespoke renderer');
assert.match(js, /function renderQcSummary/, 'monitoring should surface a QC summary');

// ---------------------------------------------------------------------------
// §4  Preserved data layer — every primary action + endpoint still wired.
// ---------------------------------------------------------------------------
const primaryActions = [
  'create-dataset', 'create-episode', 'start-import', 'save-annotation',
  'start-training', 'activate-model', 'start-simulation', 'create-deployment',
  'enqueue-learning', 'refresh-monitoring', 'write-audit', 'save-settings',
];
for (const action of primaryActions) {
  assert.match(js, new RegExp(`case '${action}'|'${action}'`), `${action} should be wired in JS runAction/descriptors`);
}
// save-annotation + refresh-monitoring fire from static HTML controls; the rest
// fire through JS-built modals/buttons (the emerald app keeps lists clean).
assert.match(html, /data-action="save-annotation"/, 'annotation pass action should be in the static markup');
assert.match(html, /data-action="refresh-monitoring"/, 'a refresh control should be in the static markup');

for (const endpoint of [
  '/api/embodied-platform/datasets',
  '/api/embodied-platform/episodes',
  '/api/embodied-platform/imports',
  '/api/embodied-platform/annotation-tasks',
  '/api/embodied-platform/training-jobs',
  '/api/embodied-platform/models',
  '/api/embodied-platform/simulation-jobs',
  '/api/embodied-platform/deployments',
  '/api/embodied-platform/learning-queue',
  '/api/embodied-platform/monitoring/overview',
  '/api/embodied-platform/audit-events',
  '/api/embodied-platform/system/settings',
]) {
  assert.match(js, new RegExp(endpoint), `${endpoint} should be present in the API client`);
}
// New backend surfacing: QC + trained-ready sub-resources.
assert.match(js, /\/qc`|datasetQcUrl/, 'QC sub-resource should be wired');
assert.match(js, /trained-ready|datasetTrainedReadyUrl/, 'trained-ready sub-resource should be wired');
assert.match(js, /function runDatasetQc/, 'a run-QC action should exist on the data module');
assert.match(js, /function markTrainedReady/, 'a mark-trained-ready action should exist on the data module');
assert.match(js, /detail\.reasons/, 'a failing trained-ready 409 should surface its reasons');

// Live/offline/RBAC/validation invariants (preserved data layer).
assert.match(js, /serviceWorker/, 'service worker/offline affordance should be wired');
assert.match(js, /demo-state\.json/, 'JSON demo fallback should be used when API is unavailable');
assert.match(js, /embodied\.signature/, 'live writes should require a signed principal');
assert.doesNotMatch(js, /X-Embodied-Role': 'admin'|X-Embodied-Role": "admin"/, 'frontend should not hard-code admin writes');
assert.match(js, /hashchange/, 'module navigation should restore deep links on hash changes');
assert.match(js, /location\.hash/, 'module navigation should support hash deep links');
assert.match(js, /localStorage/, 'offline demo writes should persist locally');
assert.match(js, /button\.disabled = !state\.ready \|\| Boolean\(writeBlockReason\(action\)\)/, 'live read-only mode should disable primary write controls');
assert.match(js, /textInput\(/, 'offline form writes should validate required text before mutating state');
assert.match(js, /state\.ready/, 'actions should be gated until initial state is loaded');
assert.match(js, /Promise\.allSettled/, 'one endpoint failure should not downgrade the whole app to demo mode');
assert.match(js, /assertOfflineReference/, 'offline-only reference checks should not block fresh live writes');
assert.match(js, /refreshState\(/, 'live writes should refresh canonical backend state after mutation');
assert.match(js, /setFieldError/, 'field-level validation should render inline accessible errors');
assert.match(js, /requireNewLearningIdentity/, 'offline learning queue should reject duplicate logical entries');
assert.match(js, /Number\.isInteger/, 'numeric validation should require bounded integers');
assert.match(js, /AbortController/, 'API reads and writes should have request timeouts');
assert.match(js, /API_READ_TIMEOUT_MS/, 'API read timeout should be explicit');
assert.match(js, /ACTION_ROLES/, 'frontend should gate live write buttons by backend role');
assert.match(js, /roleAllowedForAction/, 'role-specific live write gating should be implemented');
assert.match(js, /preserveLiveOnFailure/, 'live write refresh failures should not silently fall back to demo mode');
assert.match(
  js,
  /case 'create-episode':[\s\S]*frame_count: numberInput\('episode-frames'[\s\S]*requireNewEpisodeIdentity/,
  'episode frame validation should run before duplicate identity checks',
);
assert.doesNotMatch(js, /using local fallback/, 'live-read mode should not create volatile local rows for rejected writes');

// Global search should be a real command palette, not a focus-time demo toast.
assert.match(html, /id="globalsearch"[^>]*role="combobox"[^>]*aria-controls="search-panel"/, 'global search input should expose combobox semantics');
assert.match(html, /id="search-panel"[^>]*role="listbox"/, 'global search result panel should exist in the shell');
assert.match(css, /\.search-panel\{/, 'global search panel should be styled');
assert.match(css, /\.search-result\.active\{/, 'global search keyboard focus state should be styled');
assert.match(css, /\.search-mark\{/, 'global search hit highlights should be styled');
assert.match(js, /function buildGlobalSearchIndex/, 'global search should build an index from modules and records');
assert.match(js, /function renderGlobalSearch/, 'global search should render ranked results');
assert.match(js, /function selectGlobalSearchResult/, 'global search results should perform navigation/filter actions');
assert.match(js, /function searchRecordFilterValue/, 'global search should filter tables by raw record identifiers, not display titles');
assert.match(js, /r\.id \|\| ''[\s\S]*r\.name[\s\S]*r\.storage_uri/, 'data table filtering should include dataset ids for episode/import search handoff');
assert.match(js, /aria-activedescendant/, 'global search should manage active descendant for keyboard users');
assert.match(js, /ArrowDown[\s\S]*ArrowUp[\s\S]*Enter/, 'global search should support arrow navigation and Enter selection');
assert.match(js, /setupGlobalSearch\(\)/, 'global search should be initialized from bindShell');
assert.doesNotMatch(js, /命令面板 ⌘K（演示）/, 'global search must not be a demo-only toast');

// Accessibility + responsive.
assert.match(js, /ArrowRight/, 'tablist navigation should support keyboard arrow movement');
assert.match(js, /aria-current/, 'active module navigation should expose accessible current state');
assert.match(js, /data-label/, 'table cells should expose labels for collapsed/mobile rows');
assert.match(html, /id="rail"[^>]*role="tablist"/, 'the rail container should be a tablist');
assert.match(js, /role="tab"/, 'each rail item should be a tab');
assert.match(js, /role', 'tabpanel'/, 'each module section should be a tabpanel');
assert.match(html, /name="viewport"/, 'responsive viewport should be declared');
assert.match(css, /@media \(max-width: 900px\)/, 'responsive tablet/mobile layout should be defined');
assert.match(css, /@media \(max-width: 640px\)/, 'compact mobile layout should be defined');
assert.match(css, /prefers-reduced-motion/, 'motion should be disabled under prefers-reduced-motion');

// Login control (preserved /session flow).
for (const id of ['login-toggle', 'login-form', 'login-actor', 'login-role', 'login-passcode', 'login-submit', 'principal-label', 'logout-btn']) {
  assert.match(html, new RegExp(`id="${id}"`), `login control #${id} should exist`);
}
assert.match(html, /role="dialog"/, 'login form should be an accessible dialog');
assert.match(js, /\/api\/embodied-platform\/session/, 'login should call the session endpoint');
assert.match(js, /sessionStorage\.setItem\('embodied\.signature'/, 'login should store the signed principal signature');
assert.match(js, /sessionStorage\.removeItem\('embodied\.signature'/, 'logout should clear the stored signature');
assert.match(js, /submitLogin/, 'login submit handler should be wired');
assert.match(js, /renderPrincipal/, 'header should reflect the signed-in principal');
// Login deadlock fix: write-form locking must NOT disable the login inputs — it
// is scoped to the real module containers ('.module'); see the F10 guard below
// (the prior '.module-panel' selector was dead after the containers were renamed).
assert.match(js, /\.module input, \.module select/, 'write-form locking must be scoped to module panels so login stays usable');
assert.doesNotMatch(js, /querySelectorAll\('input, select'\)/, 'form-locking must not blanket-disable every input/select');

// Annotation task queue should be a production worklist, not a sparse demo list.
assert.match(html, /id="q-summary"/, 'annotation queue should include a live summary footer');
assert.match(css, /\.q-summary\{/, 'annotation queue summary should be styled');
assert.match(css, /\.q-status\{/, 'annotation queue item status pills should be styled');
assert.match(css, /\.q-progress\{/, 'annotation queue items should include progress bars');
assert.match(css, /\.queue\{[^}]*align-self:start;[^}]*border-bottom:1px solid var\(--line\)/, 'annotation queue should shrink to content height instead of painting a blank full-height pane');
assert.match(css, /\.q-list\{[^}]*max-height:min\(520px,calc\(100vh - 260px\)\)/, 'annotation queue list should scroll when long but avoid dead vertical space when short');
assert.match(css, /\.q-filter button span\{/, 'annotation queue filters should show counts');
assert.match(anno, /function renderQueueChrome/, 'annotation queue should render filter counts and summary metadata');
assert.match(anno, /queueProgress\(q\)/, 'annotation queue cards should compute visible progress');
assert.match(anno, /class="q-status \$\{cls\}"/, 'annotation queue cards should render semantic status pills');
assert.match(html, /id="qrestore"/, 'annotation stage should expose a queue restore control outside the collapsible queue');
assert.match(css, /\.qrestore\{[^}]*display:none/, 'queue restore control should stay hidden while the queue is open');
assert.match(css, /\.anno\.q-collapsed \.qrestore\{[^}]*display:inline-flex/, 'queue restore control should become visible after the queue is collapsed');
assert.match(anno, /function setQueueCollapsed\(collapsed\)/, 'queue collapse state should be managed through a single helper');
assert.match(anno, /setAttribute\('aria-expanded', String\(!collapsed\)\)/, 'queue collapse helper should keep aria-expanded in sync');
assert.match(anno, /on\('#qrestore', 'click', \(\) => setQueueCollapsed\(false\)\)/, 'queue restore control should reopen the collapsed queue');

// ---------------------------------------------------------------------------
// §4b  Hardening fixes — episode-identity scoping (item 1), live-write failures
// surface as errors (item 5), unsynced offline work is never silently stranded
// on a live reload (item 6). These pin the INTENT, not incidental strings.
// ---------------------------------------------------------------------------
// Item 1 (JS mirror): requireEpisodeInDataset must resolve the episode WITHIN the
// resolved dataset (filter by allowed dataset refs), NOT via the global
// findEpisode — so two datasets' identically-named episodes stay independent.
assert.match(
  js,
  /function requireEpisodeInDataset[\s\S]*?\(state\.data\.episodes \|\| \[\]\)\.find\(\(ep\) => \([\s\S]*?allowed\.includes\(ep\.dataset_id\)/,
  'requireEpisodeInDataset must resolve the episode within the resolved dataset (dataset-scoped), mirroring the backend',
);
assert.doesNotMatch(
  js,
  /function requireEpisodeInDataset[\s\S]*?requireEpisode\(episodeIdentifier/,
  'requireEpisodeInDataset must NOT use the global findEpisode/requireEpisode (that binds to another dataset\'s episode)',
);
// Item 5: a live write failure must surface as an error, never be masked as a
// 'saved to local demo' success. commitLiveWrite must await the op then refresh,
// with no swallowing catch that falls back to a local row.
assert.match(
  js,
  /async function commitLiveWrite\(operation\)\s*\{[\s\S]*?await operation\(\);[\s\S]*?await refreshState/,
  'commitLiveWrite should await the op then refresh — no catch that masks the failure',
);
// Isolate the commitLiveWrite body (up to its column-0 closing brace), strip
// line comments, and assert the CODE contains no catch / local-fallback — a catch
// that falls back to a local success here would be the masking regression.
const commitBody = (js.match(/async function commitLiveWrite\(operation\)\s*\{[\s\S]*?\n\}/) || [''])[0]
  .replace(/\/\/[^\n]*/g, '');
assert.ok(commitBody, 'commitLiveWrite should be defined');
assert.doesNotMatch(
  commitBody,
  /catch|useLocal|persistDemoState/,
  'commitLiveWrite must NOT catch a write failure and fall back to a local success',
);
// Item 6: live load must surface (not silently strand) unsynced offline work,
// and must NEVER discard it. loadLiveState builds state purely from the live
// endpoints; the mode banner detects the preserved localStorage envelope and
// warns. The envelope is only ever cleared by an explicit reset, not a live load.
assert.match(js, /function hasUnsyncedLocalWork/, 'a detector for unsynced offline work should exist (item 6)');
assert.match(
  js,
  /hasUnsyncedLocalWork\(\)[\s\S]*?未同步的离线演示数据/,
  'a live, signed, healthy session with unsynced offline work should surface a warning (item 6)',
);
const loadLiveBody = (js.match(/async function loadLiveState\(\)\s*\{[\s\S]*?\n\}/) || [''])[0]
  .replace(/\/\/[^\n]*/g, '');
assert.ok(loadLiveBody, 'loadLiveState should be defined');
assert.doesNotMatch(
  loadLiveBody,
  /removeItem\(DEMO_STATE_KEY\)/,
  'loadLiveState must NOT discard the offline demo envelope (do not lose unsynced work)',
);
// Resolution must be reachable: an explicit reset clears the envelope.
assert.match(js, /async function resetDemoState[\s\S]*?removeItem\(DEMO_STATE_KEY\)/, 'reset must clear the offline envelope so the item-6 warning can self-clear');

// ---------------------------------------------------------------------------
// §5  Monitoring instrument board + table fallback (preserved renderMonitoring).
// ---------------------------------------------------------------------------
for (const cls of ['.mon-board', '.mon-tile', '.mon-tile__value', '.mon-tile__bar', '.mon-gauge', '.mon-gauge__fill']) {
  assert.match(css, new RegExp(cls.replace(/[.-]/g, '\\$&')), `monitoring board class ${cls} should be styled`);
}
assert.match(js, /id="monitoring-board"/, 'monitoring board mount should be created');
assert.match(js, /id="monitoring-list"/, 'monitoring table fallback should be retained');
assert.match(js, /renderMonitoring/, 'monitoring should render a visual board, not only a table');
assert.match(js, /mon-tile mon-tile--/, 'monitoring metrics should render as semantic instrument tiles');
assert.match(js, /mon-gauge__fill/, 'sim success rate should render as a gauge');
assert.match(js, /sim_success_rate/, 'monitoring gauge should read sim_success_rate');
assert.match(js, /MONITORING_TILE_KEYS[\s\S]*unknownEntries/, 'unknown monitoring metrics should fall back to the table');

// ---------------------------------------------------------------------------
// §6  PWA / cache-busting / service worker (emerald light + emerald accent).
// ---------------------------------------------------------------------------
assert.match(html, /<meta name="theme-color" content="#10b981">/, 'theme-color meta should be the emerald accent');
assert.match(manifest, /"theme_color":\s*"#10b981"/, 'manifest theme_color should be emerald');
assert.match(manifest, /"background_color":\s*"#f4f4f2"/, 'manifest background_color should be the warm-zinc surface');
assert.match(manifest, /具身平台运营台/, 'PWA manifest should be localized');
assert.match(manifest, /icon\.svg/, 'PWA manifest should include an install icon');
assert.match(manifest, /maskable/, 'PWA manifest icon should support maskable surfaces');
assert.match(icon, /#10b981/, 'PWA icon should carry the emerald brand accent');
assert.doesNotMatch(icon, /#08110f|#34e0a1|#1f8f78|#2563eb/, 'PWA icon should not carry old dark-teal or Azure-blue fills');
assert.match(fixture, /机器人单元/, 'demo fixture readable descriptions should be localized');

const cssVersion = html.match(/embodied-platform\.css\?v=(\d+)/)?.[1];
const jsVersion = html.match(/embodied-platform\.js\?v=(\d+)/)?.[1];
const annoVersion = html.match(/annotation\.js\?v=(\d+)/)?.[1];
assert.ok(cssVersion, 'CSS asset should be versioned to avoid stale caches');
assert.ok(jsVersion, 'JS asset should be versioned to avoid stale caches');
assert.ok(annoVersion, 'annotation engine asset should be versioned to avoid stale caches');
assert.match(sw, /skipWaiting/, 'service worker should activate new versions promptly');
assert.match(sw, /clients\.claim/, 'service worker should claim clients after activation');
assert.match(sw, /caches\.delete/, 'service worker should clean old caches');
assert.match(sw, /manifest\.webmanifest/, 'service worker should precache the manifest');
assert.match(sw, /icon\.svg/, 'service worker should precache the PWA icon');
assert.match(sw, new RegExp(`embodied-platform\\.css\\?v=${cssVersion}`), 'service worker CSS cache version should match index.html');
assert.match(sw, new RegExp(`embodied-platform\\.js\\?v=${jsVersion}`), 'service worker JS cache version should match index.html');
assert.match(sw, new RegExp(`annotation\\.js\\?v=${annoVersion}`), 'service worker should precache the annotation engine at the index.html version');

// ---------------------------------------------------------------------------
// §7  Annotation episode-viewer engine (Stage 3). The dark stage + scrubbable
// timeline + inspector tabs are a separate engine script linked after the data
// layer; assert it is wired, reads LIVE data, and avoids the shared-scope
// `state` collision that would silently strand the viewer.
// ---------------------------------------------------------------------------
assert.match(html, /<script src="assets\/annotation\.js\?v=\d+">/, 'index.html should link the annotation engine after the data layer');
// Load order: the engine reads the data layer's globals, so it must come AFTER.
assert.ok(
  html.indexOf('embodied-platform.js') < html.indexOf('annotation.js'),
  'annotation.js must be linked after embodied-platform.js (it reads the shared data layer)',
);
// Collision guard: the engine must NOT redeclare a top-level `const state`
// (the data layer owns that name in the shared classic-script scope) and must
// be wrapped so its internals never leak. A regression here passes node --check
// per-file but throws at runtime, stranding the whole viewer.
assert.doesNotMatch(anno, /^\s*const state =/m, 'annotation engine must not redeclare the data layer top-level `const state`');
assert.match(anno, /\(function [\w]*\(\)\s*\{[\s\S]*\}\(\)\);?\s*$/, 'annotation engine should be wrapped in an IIFE so its internals never leak/collide');
// Live wiring: the queue is fed from state.data.annotation_tasks (mapped to
// episodes) with the demo list as the empty/loading fallback.
assert.match(anno, /state\.data\.annotation_tasks|state && state\.data/, 'the annotation queue should read live state.data.annotation_tasks');
assert.match(anno, /function buildQueue/, 'a live-queue builder should map annotation_tasks to queue rows');
assert.match(anno, /demoQueue/, 'the queue should fall back to the demo episode list when live data is empty');
// The viewer engine surfaces: timeline render, segment list, scrub, playback.
assert.match(anno, /function renderTimeline/, 'the timeline (segments/events/ticks) should be rendered');
assert.match(anno, /function renderSegList/, 'the inspector segment list should be rendered');
assert.match(anno, /function bindTrack/, 'the timeline should be scrubbable');
assert.match(anno, /setInterval\(tick/, 'playback should be timer-driven so it always renders');
// Save path: 通过 keeps the static data-action (single owner) and Enter routes
// the SAME save through the preserved runAction, then advances the queue.
assert.match(anno, /runAction\('save-annotation'\)/, 'the inspector pass/Enter should call the preserved save-annotation action');
assert.match(anno, /function advanceQueue/, 'passing a segment should advance to the next queue item');
assert.match(html, /data-action="save-annotation"/, 'the 通过 button keeps its static save-annotation hook (single save owner)');
// Dynamic episode ids are server data now -> escaped before innerHTML.
assert.match(anno, /<span class="mono">'\s*\+\s*esc\(epId\)/, 'the live episode id must be escaped before being written into the crumb');
// Keyboard only fires while the annotation module is active and not in an input.
assert.match(anno, /m-annotation'\)[\s\S]*classList\.contains\('on'\)/, 'annotation keyboard should only fire while the module is active');
assert.match(anno, /tagName === 'TEXTAREA' \|\| e\.target\.tagName === 'INPUT'/, 'annotation keyboard should ignore typing in inputs/textareas');
// Router/data-layer hooks the engine exposes (re-align on show, re-sync queue on load).
assert.match(anno, /window\.annoOnShow/, 'the engine should expose annoOnShow for the router');
assert.match(anno, /window\.annoSync/, 'the engine should expose annoSync so the live queue re-renders when state lands');
assert.match(js, /if \(window\.annoSync\) window\.annoSync\(\)/, 'renderActive should re-sync the annotation queue when fresh state lands');
assert.match(js, /window\.annoOnShow\(\)/, 'the router should re-align the annotation inspector when the tab becomes visible');
// Dark media stage + timeline + inspector classes are styled (ported app.css).
for (const cls of ['.anno', '.stagewrap', '.canvas', '.timeline', '.track', '.playhead', '.seg-block', '.ins-tab', '.q-item', '.vchip', '.seg-toggle']) {
  assert.match(css, new RegExp(cls.replace(/[.-]/g, '\\$&')), `annotation viewer class ${cls} should be styled`);
}
// The success toggle + the annotation-context inputs that save-annotation reads
// both live in the static inspector markup.
assert.match(html, /id="successtoggle"/, 'the annotation success toggle should be in the static inspector');
for (const id of ['annotation-dataset', 'annotation-episode', 'annotation-assignee', 'annotation-status']) {
  assert.match(html, new RegExp(`id="${id}"`), `the save-annotation input #${id} should remain in the inspector`);
}

// ---------------------------------------------------------------------------
// §8  Keyboard-first rapid segment labeling (real authored segments).
// The viewer's I/O marks + number-key skills now author REAL trajectory
// segments that feed the save-annotation payload; the demo constant labels
// are gone. These regex-over-source assertions fail the instant the mock is
// restored or the authoring/bridge logic regresses.
// ---------------------------------------------------------------------------
// (1) The hardcoded demo labels literal is GONE — restoring it re-breaks the build.
assert.doesNotMatch(js, /start_frame:\s*0,\s*end_frame:\s*64/, 'save-annotation must not ship hardcoded demo labels');
// (2) save-annotation builds its labels from the dynamic collector bridge.
assert.match(js, /labels\s*=\s*[^;]*annoCollectLabels\(\)/, 'save-annotation should build labels from the dynamic collector');
assert.match(anno, /window\.annoCollectLabels\s*=/, 'annotation engine exposes the label collector bridge');
// (5) Empty-guard: zero authored segments -> loud status/field error + no write.
assert.match(js, /annoCollectLabels[\s\S]{0,200}(length|\[\])/, 'save-annotation should guard on empty authored segments');
assert.match(js, /请先用 I\/O 标记至少一个分段/, 'empty-segments guard should surface a localized loud error');
// (3) Authoring is real, not toast-only: mark-in state + commit/recompute helpers.
assert.match(anno, /player\.markIn/, 'the engine should track a mark-in frame for segment authoring');
assert.match(anno, /function (commitSegment|recomputeBoundaries)/, 'segment authoring should commit through a shared helper');
assert.match(anno, /let boundaries/, 'boundaries should be recomputed (let), not a stale const snapshot');
assert.match(anno, /function recomputeBoundaries/, 'a recomputeBoundaries helper should run on every mutation');
// (4) Number keys 1-4 assign the active skill that the committed segment carries.
assert.match(anno, /(e\.key === '1'|case '1')[\s\S]{0,120}[Aa]ctiveSkill/, 'number key 1 should set the active skill');
assert.match(anno, /player\.activeSkill/, 'the engine should track the active skill');
// Backspace deletes the last authored segment (rapid-labeling recovery affordance).
assert.match(anno, /e\.key === 'Backspace'/, 'Backspace should delete the last authored segment');
// The collector maps authored segments to the backend label shape.
assert.match(anno, /start_frame:\s*s\.start[\s\S]{0,80}skill_id:\s*s\.skill_id/, 'the collector should map authored segments to {start_frame,end_frame,skill_id}');

// ---------------------------------------------------------------------------
// §9  Real-media annotation ("media mode"). The viewer can now annotate REAL
// robotics episodes from media/manifest.json: a selected manifest episode shows
// a native <video> driving playback, per-episode TOTAL/FPS, the gold reference
// loaded as starting segments — while the synthetic demo path is untouched.
// These tie assertions to the BEHAVIOR (mode branch + native-video clock), not
// just string presence, so a regression that re-hardcodes 240/30 or re-drives
// playback off the timer in media mode fails loudly.
// ---------------------------------------------------------------------------
// (1) The native frame surface exists in the stage and is hidden by default.
assert.match(html, /<video id="real-frame"[^>]*>/, 'a native #real-frame <video> should live in the annotation stage');
assert.match(html, /<video id="real-frame"[^>]*playsinline[^>]*>/, '#real-frame should be playsinline (inline mobile playback)');
assert.match(html, /<video id="real-frame"[^>]*preload="metadata"[^>]*>/, '#real-frame should preload only metadata');
assert.match(html, /<video id="real-frame"[^>]*object-fit:\s*contain[^>]*>/, '#real-frame should object-fit:contain the frame box');
assert.match(html, /<video id="real-frame"[^>]*display:\s*none[^>]*>/, '#real-frame should be hidden until a media episode is selected');
// (2) The manifest is fetched at init and its episodes are PREPENDED to the queue.
assert.match(anno, /fetch\('media\/manifest\.json'\)/, 'the engine should fetch media/manifest.json at init');
assert.match(anno, /function loadMediaManifest/, 'a manifest loader should build the media-episode list');
assert.match(anno, /let mediaEpisodes/, 'media episodes should be tracked (let, async-filled, non-destructive)');
assert.match(anno, /\[\.\.\.media,\s*\.\.\.base\]/, 'media episodes should be PREPENDED to the existing/synthetic queue');
// (3) TOTAL/FPS are per-episode (no longer hardcoded), and the synthetic
// defaults are preserved for restoration on switch-back.
assert.match(anno, /let TOTAL = 240, FPS = 30/, 'TOTAL/FPS must be mutable per-episode bindings, not const');
assert.doesNotMatch(anno, /const TOTAL = 240, FPS = 30/, 'TOTAL/FPS must NOT be const (media episodes reassign them)');
assert.match(anno, /const SYN_TOTAL = 240, SYN_FPS = 30/, 'synthetic defaults should be retained for restore-on-switch-back');
assert.match(anno, /TOTAL = Number\(media\.frames\)/, 'media mode should set TOTAL from media.frames');
assert.match(anno, /FPS = Number\(media\.fps\)/, 'media mode should set FPS from media.fps');
// (4) Mode branch: player.media flags media mode; selecting an item routes to
// the right entry path; synthetic stage decoration is skipped in media mode.
assert.match(anno, /player\.media/, 'the engine should track the selected media episode (mode flag)');
assert.match(anno, /function enterMediaMode/, 'selecting a media episode should enter media mode');
assert.match(anno, /function enterSyntheticMode/, 'switching back should restore synthetic mode cleanly');
assert.match(anno, /if \(!player\.media\)\s*\{[\s\S]*?bboxAt\(f\)/, 'render() must NOT touch the synthetic bbox/grip in media mode');
// (5) Playback in VIDEO media mode is the native <video>: setPlaying drives the
// video and RETURNS before the synthetic/frame timer (no double-drive), and the
// video clock feeds state.cur via timeupdate. FRAME-SEQUENCE media (and synthetic)
// use the timer instead (asserted in §11), so the video path is guarded by
// `!player.frameMode`.
assert.match(anno, /if \(player\.media && !player\.frameMode\)\s*\{[\s\S]*?vid\.play\(\)[\s\S]*?return;/, 'setPlaying in VIDEO media mode should drive the <video> then return before the timer');
assert.match(anno, /addEventListener\('timeupdate'/, "the video's timeupdate should push state.cur into render()");
assert.match(anno, /vid\.currentTime \* FPS/, 'timeupdate should map video.currentTime to a real frame number');
assert.match(anno, /addEventListener\('ended'[\s\S]*?setPlaying\(false\)/, "the video's ended should stop playback");
assert.match(anno, /vid\.currentTime = player\.cur \/ FPS/, 'seek in media mode should move the native video playhead');
assert.match(anno, /vid\.playbackRate = player\.speed/, 'speed buttons should set the native video playbackRate in media mode');
// (6) The gold reference is loaded as the starting segments, preserving the
// ORIGINAL skill_id for the save payload (not the display fallback).
assert.match(anno, /function loadGoldSegments/, 'media episodes with a gold ref should load it as starting segments');
assert.match(anno, /fetch\(media\.gold\)/, 'the gold reference should be fetched from media.gold');
assert.match(anno, /skill_id:\s*g\.skill_id/, 'loaded gold segments must preserve the original skill_id for the save payload');
// (7) The "honest 通过" gate survives media mode: a save that left a field error
// (e.g. an offline media dataset not in the demo data layer) must NOT advance.
assert.match(anno, /\[aria-invalid="true"\][\s\S]*?return/, 'afterSave must not advance when the save left an inline field error');

// (8) FRAME-SEQUENCE media mode: an episode with a framesDir is annotated from
// extracted frame images (codec-independent — renders in any browser) driven by
// the timer, not the <video>. This is the path the demo records.
assert.match(anno, /framesDir:\s*e\.framesDir/, 'the manifest loader should carry framesDir onto media episodes');
assert.match(anno, /const framePath = \(media, idx\)/, 'a framePath helper should build f000.jpg.. paths under framesDir');
assert.match(anno, /if \(media\.framesDir\)\s*\{[\s\S]*?player\.frameMode = true/, 'enterMediaMode should select FRAME mode when the episode has a framesDir');
assert.match(anno, /player\.frameMode && player\.media[\s\S]*?real-frame-img[\s\S]*?framePath/, 'render() must update the frame <img> at the playhead in frame mode');
assert.match(anno, /real-frame-img/, 'index/engine should reference the frame-image element');
assert.match(html, /id="real-frame-img"/, 'the stage must contain the frame-sequence <img> element');

// (9) PER-SEGMENT LABELING: every segment can be (re)labeled individually — each
// segment row renders clickable label chips, and clicking one reassigns THAT
// segment's skill label (carried into the save payload). Pins the capability the
// demo needs ("add a label on each segment").
assert.match(anno, /function relabelSegment/, 'each segment must be individually (re)labelable via relabelSegment');
assert.match(anno, /class="seg-chip[\s\S]*?data-seg="\$\{s\.id\}"[\s\S]*?data-skill/, 'segment rows must render per-segment clickable label chips');
assert.match(anno, /relabelSegment\(c\.dataset\.seg, c\.dataset\.skill\)/, 'clicking a label chip must relabel that specific segment');
assert.match(anno, /s\.skill_id = sk\.id;\s*s\.name = sk\.name;\s*s\.color = sk\.color/, 'relabelSegment must update skill_id (save payload) + display name/color');

// (10) SIGNAL-BASED AUTO-LABEL: propose segments from the episode's gripper signal
// (a REAL automatic proposal, reviewed by the human via the chips). The learned
// (model-assisted) labeler is scaffolded in ml/segment_labeler.py behind an honesty
// gate (no circular output on one annotated episode) — not asserted here.
assert.match(anno, /function segmentsFromGripper/, 'a signal-based segmenter must derive segments from the gripper signal');
assert.match(anno, /function autoLabelFromSignal/, 'the viewer must expose a signal-based auto-label action');
assert.match(anno, /gripper: e\.gripper/, 'the manifest loader must carry the gripper signal onto media episodes');
assert.match(anno, /skill_id: 'approach'[\s\S]*?skill_id: 'grasp'[\s\S]*?skill_id: 'place'/, 'gripper segmentation must map open->closed->open to approach/grasp/place');
assert.match(html, /id="autolabel"/, 'the segment section must contain the ⚡ 自动标注 (auto-label) control');

// ---------------------------------------------------------------------------
// §10  Code-review findings #1–#6 (annotation viewer correctness). These pin the
// fixed BEHAVIOR so a regression to the old "save fails but advances/wipes/toasts
// 已通过" or "synthetic TOTAL hardcoded 240" path fails the build loudly.
// ---------------------------------------------------------------------------
// #1: runAction must report whether the write landed — TRUE after the switch
// completes, FALSE in the swallowing catch — so the annotation pass gate can only
// advance on a real save. Region-bound to runAction's try/catch shape (a loose
// /return false/ would match other helpers and never fail on regression).
assert.match(
  js,
  /return true;\s*\}\s*catch \(error\) \{[\s\S]*?setStatus[\s\S]*?return false;/,
  'runAction must return true after a landed write and false in the swallowing catch (annotation pass gates on this)',
);
// #1 (annotation side): the pass gate must consume runAction's boolean (advance
// only when ok), and #b-pass click must stopPropagation + route through
// passAndAdvance so it is the single save owner (not the shell's delegated handler).
assert.match(anno, /runAction\('save-annotation'\)\.then\(\(ok\) => \{ if \(ok\) afterSave\(\); \}\)/, 'passAndAdvance must advance only when runAction resolves truthy (the save actually landed)');
assert.match(anno, /on\('#b-pass', 'click', \(e\) => \{ e\.stopPropagation\(\); passAndAdvance\(\); \}\)/, 'the #b-pass click must stopPropagation and route through passAndAdvance (single save owner)');
// #2: synthetic TOTAL must come from the episode's real frame count, not a
// hardcoded 240 — enterSyntheticMode takes a frames arg and binds TOTAL from it,
// and applyEpisodeMode passes the per-row frames from buildQueue.
assert.match(anno, /function enterSyntheticMode\(epId, frames\)/, 'enterSyntheticMode must accept a per-episode frames argument');
assert.match(anno, /TOTAL = Number\(frames\) \|\| SYN_TOTAL/, 'enterSyntheticMode must set TOTAL from the bound frames (not a hardcoded 240)');
assert.match(anno, /function applyEpisodeMode/, 'a shared applyEpisodeMode should resolve media vs synthetic mode + per-episode TOTAL');
assert.match(anno, /enterSyntheticMode\(epId, row \? row\.frames : SYN_TOTAL\)/, 'applyEpisodeMode must pass the per-row frame count into enterSyntheticMode');
// #3: advanceQueue must not silently wrap to an already-processed queue[0]; at the
// end of the queue it clears the authored segments so a second Enter loud-no-ops.
assert.match(anno, /const next = queue\[idx \+ 1\];/, 'advanceQueue must look only at the NEXT item (no wrap to queue[0])');
assert.match(anno, /已通过 · 队列已全部处理完/, 'advanceQueue end-of-queue branch should say the queue is fully processed (no silent wrap)');
// #4: commitSegment must reject overlapping/duplicate segments before pushing.
assert.match(anno, /if \(segments\.some\(\(s\) => start < s\.end && end > s\.start\)\)/, 'commitSegment must reject a segment overlapping any existing one');
// #5: switching episodes must reset the save-form status select to its default so
// it never bleeds across episodes.
assert.match(anno, /getElementById\('annotation-status'\); if \(st\) st\.value = 'review'/, 'applyEpisodeMode must reset the annotation status select per episode (Fix #5)');
// #6: offline new-episode identity must be dataset-SCOPED (mirroring the backend's
// dataset-scoped create_episode), not the global findEpisode.
assert.match(
  js,
  /function requireNewEpisodeIdentity\(datasetIdentifier, episodeId\)[\s\S]*?allowed\.includes\(ep\.dataset_id\)/,
  'requireNewEpisodeIdentity must be dataset-scoped (resolve the dataset, match within it), mirroring the backend',
);
assert.doesNotMatch(
  js,
  /function requireNewEpisodeIdentity\(episodeId\)/,
  'requireNewEpisodeIdentity must not be the old global (datasetless) identity check',
);
assert.match(js, /requireNewEpisodeIdentity\(datasetId, episodeId\)/, 'the create-episode caller must pass the dataset into requireNewEpisodeIdentity');

// ---------------------------------------------------------------------------
// §11  Functional-exam fixes (items 1-9). Each pins the fixed BEHAVIOR so a
// revert to the broken state fails the build.
// ---------------------------------------------------------------------------
// Item 1: the import modal must NOT pre-fill an hf://… / s3:// storage_uri that
// parse_lerobot_root rejects — the URI field is BLANK with an expected-form
// placeholder, and the dataset name stays pre-filled from the row.
assert.match(
  js,
  /function openImportModal[\s\S]*?id="dataset-uri"[^>]*placeholder="file:\/\/\//,
  'openImportModal must leave the URI blank with a file:/// placeholder (item 1)',
);
assert.doesNotMatch(
  js,
  /function openImportModal[\s\S]*?id="dataset-uri"[^>]*value="\$\{escapeHtml\(dataset\.storage_uri/,
  'openImportModal must NOT pre-fill the rejected storage_uri into the import URI (item 1)',
);
assert.match(
  js,
  /function openImportModal[\s\S]*?id="dataset-name"[^>]*value="\$\{escapeHtml\(dataset\.name/,
  'openImportModal must keep the dataset name pre-filled from the row (item 1)',
);

// Item 2: a create-episode modal + a Data-toolbar trigger now wire the orphaned
// 'create-episode' action; the four inputs match what runAction reads EXACTLY.
assert.match(js, /function openCreateEpisodeModal/, 'a create-episode modal opener should exist (item 2)');
assert.match(js, /submitAction:\s*'create-episode'/, 'the episode modal should submit the create-episode action (item 2)');
assert.match(js, /openCreateEpisodeModal\(\)/, "runAction('create-episode') should run from the modal onSubmit (item 2)");
assert.match(html, /id="data-create-episode-btn"/, 'the Data toolbar should carry a 登记片段 trigger (item 2)');
assert.match(html, /登记片段/, 'the create-episode trigger should be labeled 登记片段 (item 2)');
assert.match(js, /getElementById\('data-create-episode-btn'\)|#data-create-episode-btn/, 'the 登记片段 trigger should be bound to openCreateEpisodeModal (item 2)');
for (const id of ['episode-dataset', 'episode-id', 'episode-cell', 'episode-frames']) {
  assert.match(js, new RegExp(`function openCreateEpisodeModal[\\s\\S]*?id="${id}"`), `the episode modal must render input #${id} matching runAction (item 2)`);
  assert.match(js, new RegExp(`'${id}'`), `runAction create-episode must read #${id} (item 2)`);
}

// Item 3: an offline dashboard recompute helper mirrors the backend
// MonitoringOverview from the live collections, used by all three dashboards
// only when offline (live keeps reading state.data.monitoring).
assert.match(js, /function deriveMonitoring\(d\)/, 'deriveMonitoring should recompute the monitoring shape offline (item 3)');
assert.match(js, /dataset_count:\s*\(d\.datasets/, 'deriveMonitoring should count datasets from the live collection (item 3)');
assert.match(js, /episode_count:\s*\(d\.episodes/, 'deriveMonitoring should count episodes from the live collection (item 3)');
assert.match(js, /state\.live \? \(d\.monitoring \|\| \{\}\) : deriveMonitoring\(d\)/, 'monitoringView should use the API offline-or-live seam (item 3)');
// All three dashboards route through the offline-aware view, not the raw fixture.
assert.match(js, /renderMonitoring\(monitoringView\(state\.data\)\)/, 'renderMonitoring should use the offline-aware monitoringView (item 3)');
assert.match(js, /function dataMetrics\(\)\s*\{\s*const d = state\.data, m = monitoringView\(d\)/, 'dataMetrics tiles should use monitoringView (item 3)');
assert.match(js, /function renderOverview\(\)\s*\{\s*const d = state\.data, m = monitoringView\(d\)/, 'renderOverview should use monitoringView (item 3)');

// Item 4: transitionJob has an offline branch that advances the in-memory item
// through the client JOB_TRANSITIONS map, stamps updated_at, audits + persists.
assert.match(
  js,
  /async function transitionJob[\s\S]*?if \(!state\.live\)\s*\{[\s\S]*?JOB_TRANSITIONS\[item\.status[\s\S]*?item\.updated_at = new Date\(\)\.toISOString\(\)[\s\S]*?appendLocalAudit\([\s\S]*?persistDemoState\(\)[\s\S]*?renderAll\(\)/,
  'transitionJob must advance offline via JOB_TRANSITIONS + audit + persist + render (item 4)',
);

// Item 5: activateModelRow has an offline branch setting active on the target and
// clearing it on all others, then audits + persists.
assert.match(
  js,
  /async function activateModelRow[\s\S]*?if \(!state\.live\)\s*\{[\s\S]*?state\.data\.models\.forEach[\s\S]*?appendLocalAudit\('model\.activate'[\s\S]*?persistDemoState\(\)[\s\S]*?renderAll\(\)/,
  'activateModelRow must flip the single-active flag offline + audit + persist + render (item 5)',
);

// Item 6: the bulk-QC button is disabled offline (matching the row-action guard).
assert.match(js, /id="data-bulk-qc"\$\{state\.live \? '' : ' disabled title="需要连接实时后端"'\}/, 'bulk QC must be disabled offline (item 6)');

// Item 7: value()/textInput()/numberInput() fail loud (throw) on a missing field
// instead of TypeError-ing on null.
assert.match(
  js,
  /function value\(id\)\s*\{[\s\S]*?if \(!el\) throw new FieldValidationError/,
  'value() must throw a FieldValidationError when the element is missing (item 7)',
);

// Item 8: the QC gate is WARN-ONLY — start-training warns but proceeds when the
// dataset is not trained_ready (no block).
assert.match(
  js,
  /case 'start-training':[\s\S]*?!trainingDataset\.trained_ready[\s\S]*?window\.toast\('该数据集尚未通过 QC 门禁（仍可继续训练）', true\)/,
  'start-training must WARN (not block) when the dataset is not QC-ready (item 8)',
);

// Item 9: the enqueue-learning payload carries a dataset_id (exact key), sourced
// from a learning-dataset input, and the offline dedup considers the dataset.
assert.match(js, /id="learning-dataset"/, 'the learning create modal should add a dataset selector (item 9)');
assert.match(js, /const payload = \{ episode_id: episodeId, dataset_id: datasetId, reason, priority \}/, 'enqueue-learning must send dataset_id (exact key) (item 9)');
assert.match(js, /requireNewLearningIdentity\(episodeId, reason, priority, datasetId\)/, 'the offline learning dedup must consider the dataset (item 9)');
assert.match(js, /function requireNewLearningIdentity\(episodeId, reason, priority, datasetId\)/, 'requireNewLearningIdentity must accept the dataset in its dedup tuple (item 9)');

// ---------------------------------------------------------------------------
// Blue-team regression guards — frontend findings (white-team adjudication
// 2026-06-08). These are static-source assertions (this harness reads the SPA
// source, not a live browser), pinning the corrected behavior of each fix.
// ---------------------------------------------------------------------------

// F10: syncWriteControls' form-lock must select the REAL module containers
// ('.module'); the dead '.module-panel' selector (containers were renamed) never
// matched, so module inputs were never disabled in live+unsigned/degraded mode.
// Assert the live selector exists, and that no DEAD '.module-panel' selector
// survives. ('\b' boundary so the explanatory comment "module-panel form
// controls" — which has no leading dot — does not satisfy the negative.)
assert.match(
  js,
  /querySelectorAll\('\.module input, \.module select'\)/,
  'F10: syncWriteControls must lock .module inputs (not the dead .module-panel selector)',
);
assert.doesNotMatch(js, /\.module-panel\b/, 'F10: the dead .module-panel selector must be gone');

// F11: aria-controls must be set on ACTIVATION (after ensureModule lazily builds
// the panel) so the referenced tabpanel exists and never dangles — NOT in
// buildRail, where 8/11 panels do not yet exist at initial load. Anchor the
// assertion to the post-ensureModule context so a regression that moves the call
// back to load-time (where the panel doesn't exist yet) fails this guard.
assert.match(
  js,
  /ensureModule\(id\)[\s\S]{0,400}setAttribute\('aria-controls', 'm-' \+ id\)/,
  'F11: aria-controls must be set on activation AFTER ensureModule builds the panel (no dangling ARIA ref)',
);

// F13: a poisoned localStorage demo-state with datasets:[null] must be sanitized
// in normaliseState (which runs before any renderer), dropping non-object members
// so renderDataTable never dereferences r.name on null OUTSIDE the try/catch.
assert.match(
  js,
  /\.filter\(\(item\) => item && typeof item === 'object'\)/,
  'F13: normaliseState must drop non-object collection members (poisoned datasets:[null])',
);

console.log('Embodied platform audit passed');
