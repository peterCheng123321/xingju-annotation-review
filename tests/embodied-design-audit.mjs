import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const UNIFIED_PLATFORM_URL = 'http://127.0.0.1:8099/app/';
const UNIFIED_LABELER_URL = 'http://127.0.0.1:8099/labeler/';
const LEGACY_LABELER_URL = 'http://127.0.0.1:8000/embodied.html';
const LEGACY_PLATFORM_URL = 'http://127.0.0.1:8000/index.html';
const LEGACY_API_URL = 'http://127.0.0.1:8001';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

const html = read('embodied.html');
const readme = read('README.md');
const devScript = read('scripts/dev.sh');
const indexHtml = read('index.html');
const opsHtml = read('ops.html');
const backendMain = read('backend/api/main.py');

assert(html.includes(UNIFIED_LABELER_URL), 'old embodied.html should redirect to the unified hosted labeler');
assert(html.includes('window.location.replace(target.toString())'), 'old embodied.html should perform an immediate client redirect');
assert(html.includes('id="unified-labeler-link"'), 'old embodied.html should include a manual fallback link');
assert(!html.includes('assets/embodied/embodied.js'), 'old embodied.html must not load the retired standalone labeler bundle');
assert(!html.includes('assets/console/embodied-console.js'), 'old embodied.html must not load old standalone console wiring');
assert(!html.includes(LEGACY_API_URL), 'old embodied.html must not point at the split backend');
assert(indexHtml.includes(UNIFIED_PLATFORM_URL), 'old index.html should redirect to the unified platform');
assert(indexHtml.includes('window.location.replace(target.toString())'), 'old index.html should perform an immediate client redirect');
assert(indexHtml.includes('id="unified-platform-link"'), 'old index.html should include a manual fallback link');
assert(opsHtml.includes(UNIFIED_PLATFORM_URL), 'old ops.html should redirect to the unified platform');
assert(opsHtml.includes('window.location.replace(target.toString())'), 'old ops.html should perform an immediate client redirect');
assert(opsHtml.includes('id="unified-platform-link"'), 'old ops.html should include a manual fallback link');

for (const [name, source] of [
  ['README.md', readme],
  ['scripts/dev.sh', devScript],
]) {
  assert(source.includes(UNIFIED_PLATFORM_URL), `${name} should point operators to the unified platform`);
  assert(source.includes(UNIFIED_LABELER_URL), `${name} should point operators to the unified labeler`);
  assert(!source.includes(LEGACY_PLATFORM_URL), `${name} should not advertise the retired standalone platform`);
  assert(!source.includes(LEGACY_LABELER_URL), `${name} should not advertise the retired standalone labeler`);
  assert(!source.includes(LEGACY_API_URL), `${name} should not advertise the retired split backend`);
}

for (const [name, source] of [
  ['index.html', indexHtml],
  ['ops.html', opsHtml],
]) {
  assert(source.includes(UNIFIED_PLATFORM_URL), `${name} should send users directly to the unified platform`);
  assert(!source.includes('href="embodied.html"'), `${name} should not link to the retired standalone labeler`);
  assert(!source.includes('data-section='), `${name} should not keep old standalone hash-route modules`);
  assert(!source.includes('annotationModeRegistry'), `${name} should not keep old annotation workstation state`);
}

for (const retiredPath of [
  'assets/embodied/embodied.js',
  'assets/embodied/embodied.css',
  'assets/embodied/demo_episode.mp4',
  'assets/embodied/sprite.png',
  'assets/embodied/label_schemas.json',
  'assets/annotation/pedestrian-crossing-demo.mp4',
  'assets/annotation/classification-sneakers-demo.jpg',
  'assets/annotation/ocr-invoice-demo.jpg',
  'assets/annotation/pointcloud-lidar-demo.png',
  'assets/annotation/medical-ct-demo.png',
  'assets/console/console.css',
  'assets/console/console.js',
  'assets/console/ops.js',
  'assets/console/embodied-console.js',
  'scripts/prep_embodied_demo.py',
  'tests/annotation-studio-audit.mjs',
  'tests/sidebar-routing-audit.mjs',
  'tests/console-design-audit.mjs',
  'tests/control-design-audit.mjs',
  'backend/api/embodied/routes.py',
  'backend/api/embodied/datasets.py',
  'backend/tests/embodied/test_embodied.py',
  'backend/tests/embodied/test_dataset_routes.py',
]) {
  assert(!fs.existsSync(path.join(root, retiredPath)), `${retiredPath} should be deleted from the retired standalone repo`);
}
assert(!backendMain.includes('from .embodied.routes import router as embodied_router'), 'old backend entrypoint should not import retired embodied API routes');
assert(!backendMain.includes('app.include_router(embodied_router)'), 'old backend entrypoint should not include retired embodied API routes');
assert(!backendMain.includes('/embodied-assets'), 'old backend entrypoint should not mount retired demo assets');
assert(!backendMain.includes('/embodied-cache'), 'old backend entrypoint should not mount retired materialized bundles');

console.log('Embodied migration audit passed');
