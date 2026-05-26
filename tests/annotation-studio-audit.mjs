import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const html = readFileSync(resolve('index.html'), 'utf8');
const annotationMarkup = html.match(/<section id="annotation-section"[\s\S]*?<!-- 项目管理 -->/)?.[0] || '';

assert.match(html, /const\s+annotationModeRegistry\s*=\s*{/, 'annotation studio should define a task-mode registry');
assert.match(html, /window\.annotationModeRegistry\s*=\s*annotationModeRegistry;/, 'annotation mode registry should be inspectable for QA');

const requiredModes = [
  'classification',
  'object-detection',
  'segmentation',
  'keypoints',
  'ocr-document',
  'video',
  '3d-point-cloud',
  'medical-imaging',
];

const requiredDemoAssets = {
  classification: 'assets/annotation/classification-sneakers-demo.jpg',
  'ocr-document': 'assets/annotation/ocr-invoice-demo.jpg',
  '3d-point-cloud': 'assets/annotation/pointcloud-lidar-demo.png',
  'medical-imaging': 'assets/annotation/medical-ct-demo.png',
};

const requiredDemoVideos = {
  'object-detection': 'assets/annotation/pedestrian-crossing-demo.mp4',
  segmentation: 'assets/annotation/pedestrian-crossing-demo.mp4',
  keypoints: 'assets/annotation/pedestrian-crossing-demo.mp4',
  video: 'assets/annotation/pedestrian-crossing-demo.mp4',
};

for (const mode of requiredModes) {
  assert.match(html, new RegExp(`['"]?${mode}['"]?:\\s*{`), `annotation registry missing ${mode} mode`);
  assert.match(annotationMarkup, new RegExp(`data-mode="${mode}"`), `annotation task switcher should expose ${mode}`);
}

for (const [mode, assetPath] of Object.entries(requiredDemoAssets)) {
  assert.match(html, new RegExp(`['"]?${mode}['"]?:\\s*{[\\s\\S]*demoAsset:\\s*{[\\s\\S]*src:\\s*['"]${assetPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`), `${mode} should define a local demo asset`);
  assert.doesNotMatch(assetPath, /\.svg$/i, `${mode} demo asset should be real media, not generated SVG`);
  assert.equal(existsSync(resolve(assetPath)), true, `${mode} demo asset is missing at ${assetPath}`);
}

for (const [mode, assetPath] of Object.entries(requiredDemoVideos)) {
  assert.match(html, new RegExp(`['"]?${mode}['"]?:\\s*{[\\s\\S]*demoVideo:\\s*{[\\s\\S]*src:\\s*['"]${assetPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`), `${mode} should define a real demo video`);
  assert.equal(existsSync(resolve(assetPath)), true, `${mode} demo video is missing at ${assetPath}`);
}

const requiredTargets = [
  'annotation-mode-switcher',
  'annotation-session-bar',
  'annotation-stepper',
  'annotation-context-strip',
  'annotation-tool-rail',
  'annotation-canvas-shell',
  'annotation-inspector',
  'annotation-history-log',
  'annotation-export-preview',
];

for (const targetId of requiredTargets) {
  assert.match(annotationMarkup, new RegExp(`id="${targetId}"`), `annotation shell missing #${targetId}`);
}

const requiredActions = [
  'annotation-set-mode',
  'annotation-select-tool',
  'annotation-create-sample',
  'annotation-select-annotation',
  'annotation-delete-annotation',
  'annotation-update-field',
  'annotation-prev-asset',
  'annotation-next-asset',
  'annotation-undo',
  'annotation-reset',
  'annotation-export-preview',
  'annotation-save-draft',
  'annotation-skip-task',
  'annotation-submit-task',
];

for (const action of requiredActions) {
  assert.match(html, new RegExp(`['"]${action}['"]:\\s*{`), `action registry missing ${action}`);
}

const requiredFunctions = [
  'renderAnnotationStudio',
  'renderAnnotationModeSwitcher',
  'renderAnnotationSessionBar',
  'renderAnnotationToolRail',
  'renderAnnotationViewer',
  'renderAnnotationInspector',
  'renderAnnotationHistory',
  'renderAnnotationExportPreview',
  'setAnnotationMode',
  'selectAnnotationTool',
  'createAnnotationSample',
  'deleteSelectedAnnotation',
  'updateSelectedAnnotationField',
  'validateAnnotationMode',
  'exportAnnotationModePayload',
  'getCocoExport',
  'getLabelStudioExport',
  'getOpenLabelExport',
  'getMedicalExport',
];

for (const fn of requiredFunctions) {
  assert.match(html, new RegExp(`function\\s+${fn}\\s*\\(`), `missing ${fn} implementation`);
}

assert.match(html, /COCO-like/, '2D export preview should name COCO-like payloads');
assert.match(html, /Label Studio-like/, 'OCR/configurable export preview should name Label Studio-like payloads');
assert.match(html, /OpenLABEL-like/, 'video and 3D export preview should name OpenLABEL-like payloads');
assert.match(html, /DICOM SEG\/SR planning/, 'medical export preview should name DICOM SEG/SR planning payloads');
assert.match(html, /function\s+renderAnnotationDemoAsset\s*\(/, 'annotation viewer should have a shared demo asset renderer');
assert.match(html, /data-annotation-demo-asset/, 'non-video modes should render local demo assets');
assert.match(html, /function\s+renderAnnotationDemoVideo\s*\(/, 'annotation viewer should have a shared demo video renderer');
assert.match(html, /function\s+getAnnotationMediaUri\s*\(/, 'export preview should resolve image or video demo media URI');
assert.match(html, /demo_asset_uri:\s*getAnnotationMediaUri\(mode\)/, 'export preview should include resolved demo media URI');
assert.match(html, /function\s+bindAnnotationCanvasInteractions\s*\(/, 'canvas tools should bind real pointer interactions');
assert.match(html, /function\s+createAnnotationFromCanvasInteraction\s*\(/, 'canvas tools should create/update annotations from pointer input');
assert.match(html, /data-annotation-viewer/, 'annotation viewer should expose a pointer interaction target');
assert.match(html, /demoVideo:\s*{[\s\S]*src:\s*['"]assets\/annotation\/pedestrian-crossing-demo\.mp4['"]/, 'video mode should point to a bundled demo clip');
assert.match(html, /data-annotation-demo-video/, 'video mode should render a real video player');
assert.match(html, /<video[\s\S]*controls[\s\S]*muted[\s\S]*playsinline/, 'demo clip should be playable without custom fake controls');
assert.match(html, /<video[\s\S]*autoplay[\s\S]*loop[\s\S]*muted[\s\S]*playsinline[\s\S]*preload="auto"/, 'demo clips should auto-load and loop as muted playable video');
assert.match(html, /annotation-platform-video-annotator/, 'all workstation video tasks should use the shared platform video annotator shell');
assert.match(html, /annotation-video-primary-controls/, 'workstation video shell should expose standardized primary controls');
assert.match(html, /annotation-video-secondary-controls/, 'workstation video shell should expose standardized secondary/source controls');
assert.match(html, /data-annotation-video-source-status/, 'workstation video shell should report real source diagnostics');
assert.match(html, /data-annotation-video-time/, 'workstation video shell should expose current time and duration');
assert.match(html, /data-annotation-video-retry/, 'workstation video shell should expose a retry control for failed video loads');
assert.match(html, /annotation-video-open-full/, 'workstation video shell should link to the full temporal video annotator');
assert.match(html, /href="embodied\.html"/, 'workstation video shell should open the shared embodied video annotator for temporal labeling');
assert.match(html, /data-annotation-video-status/, 'video viewer should expose loading/playback status');
assert.match(html, /function\s+initializeAnnotationVideoPlayback\s*\(/, 'video viewer should actively start muted demo playback after render');
assert.match(html, /initializeAnnotationVideoPlayback\(\);/, 'annotation render cycle should initialize video playback');
assert.match(html, /sourceUrl:\s*['"]https:\/\/zenodo\.org\/records\/15497106['"]/, 'demo clip should keep source attribution metadata');
assert.equal(existsSync(resolve('assets/annotation/pedestrian-crossing-demo.mp4')), true, 'bundled annotation demo video is missing');
assert.equal(annotationMarkup.includes('医生只需确认红色区域是否覆盖肿瘤边界。'), false, 'workstation should not stay locked to one CT task');
assert.equal(annotationMarkup.includes('CT-2025-001 · 第 86 / 142 层'), false, 'canvas title should render from active task state');
