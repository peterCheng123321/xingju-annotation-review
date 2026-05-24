/**
 * Embodied-AI sub-task annotation labeler.
 *
 * Vanilla ES module — no build step.
 */

// Source video metadata. demo_episode.mp4 is 15 fps (verified via ffprobe in T5 prep).
const VIDEO_FPS = 15;

const video = document.getElementById('video');
const videoError = document.getElementById('video-error');
const scrubBar = document.getElementById('scrub-bar');
const scrubFill = document.getElementById('scrub-fill');
const scrubHead = document.getElementById('scrub-head');
const btnPlay = document.getElementById('btn-play');
const btnBack10 = document.getElementById('btn-back-10');
const btnBack1 = document.getElementById('btn-back-1');
const btnFwd1 = document.getElementById('btn-fwd-1');
const btnFwd10 = document.getElementById('btn-fwd-10');
const timeCurrent = document.getElementById('time-current');
const timeTotal = document.getElementById('time-total');
const frameCurrent = document.getElementById('frame-current');
const frameTotal = document.getElementById('frame-total');

function fmtTime(seconds) {
    const m = Math.floor(seconds / 60);
    const s = (seconds % 60).toFixed(3).padStart(6, '0');
    return `${String(m).padStart(2, '0')}:${s}`;
}

function frameOf(seconds) { return Math.round(seconds * VIDEO_FPS); }
function timeOfFrame(frame) { return frame / VIDEO_FPS; }

function updateTimeUI() {
    const cur = video.currentTime || 0;
    const dur = video.duration || 0;
    timeCurrent.textContent = fmtTime(cur);
    timeTotal.textContent = isFinite(dur) ? fmtTime(dur) : '--:--.---';
    frameCurrent.textContent = frameOf(cur);
    frameTotal.textContent = isFinite(dur) ? frameOf(dur) : '?';
    const pct = dur > 0 ? (cur / dur) * 100 : 0;
    scrubFill.style.width = pct + '%';
    scrubHead.style.left = pct + '%';
}

function stepFrame(delta) {
    const f = frameOf(video.currentTime || 0) + delta;
    const target = Math.max(0, timeOfFrame(f));
    if (isFinite(video.duration)) {
        video.currentTime = Math.min(video.duration, target);
    } else {
        video.currentTime = target;
    }
}

function togglePlay() {
    if (video.paused) {
        video.play();
        btnPlay.innerHTML = '<i class="fa fa-pause text-base"></i>';
    } else {
        video.pause();
        btnPlay.innerHTML = '<i class="fa fa-play text-base pl-0.5"></i>';
    }
}

video.addEventListener('loadedmetadata', updateTimeUI);
video.addEventListener('timeupdate', updateTimeUI);
video.addEventListener('error', () => {
    video.classList.add('opacity-0');
    videoError.classList.remove('hidden');
});

btnPlay.addEventListener('click', togglePlay);
video.addEventListener('click', togglePlay);  // standard UX: click video toggles play
btnBack10.addEventListener('click', () => stepFrame(-10));
btnBack1.addEventListener('click', () => stepFrame(-1));
btnFwd1.addEventListener('click', () => stepFrame(1));
btnFwd10.addEventListener('click', () => stepFrame(10));

// Click + drag the scrub bar to seek. Drag listens at the window level so the
// user can drag past the bar's left/right edges without losing the gesture.
let scrubDragging = false;
function seekFromScrub(clientX) {
    const rect = scrubBar.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    if (isFinite(video.duration)) {
        video.currentTime = pct * video.duration;
    }
}
scrubBar.addEventListener('mousedown', (e) => {
    scrubDragging = true;
    seekFromScrub(e.clientX);
    e.preventDefault();   // prevent text selection while dragging
});
window.addEventListener('mousemove', (e) => {
    if (scrubDragging) seekFromScrub(e.clientX);
});
window.addEventListener('mouseup', () => { scrubDragging = false; });

document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === ' ') { e.preventDefault(); togglePlay(); }
    else if (e.key === ',') { e.preventDefault(); stepFrame(e.shiftKey ? -10 : -1); }
    else if (e.key === '.') { e.preventDefault(); stepFrame(e.shiftKey ? 10 : 1); }
});

console.log('embodied.js: video controls ready');

// ----------------------------------------------------------------------------
// Label palette (5 skills, fixed taxonomy)
// ----------------------------------------------------------------------------

const SKILLS = [
    { id: 'reach', label: '接近 reach', color: '#7c3aed' },
    { id: 'grasp', label: '抓取 grasp', color: '#10b981' },
    { id: 'place', label: '放置 place', color: '#f59e0b' },
    { id: 'lift',  label: '抬起 lift',  color: '#0ea5e9' },
    { id: 'idle',  label: '空闲 idle', color: '#71717a' },
];

const state = {
    activeSkillId: SKILLS[0].id,
};

const palette = document.getElementById('palette');

function renderPalette() {
    palette.innerHTML = '';
    SKILLS.forEach((skill, idx) => {
        const pill = document.createElement('button');
        pill.className = 'skill-pill flex items-center gap-2 rounded-full px-3.5 py-2 text-sm bg-zinc-800 hover:bg-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-900 transition';
        pill.dataset.skillId = skill.id;
        pill.setAttribute('role', 'radio');
        pill.setAttribute('aria-checked', String(skill.id === state.activeSkillId));
        if (skill.id === state.activeSkillId) pill.classList.add('active');
        pill.innerHTML = `
            <span class="font-mono text-xs text-zinc-500">${idx + 1}</span>
            <span class="inline-block w-3 h-3 rounded-full" style="background:${skill.color}"></span>
            <span>${skill.label}</span>
        `;
        pill.addEventListener('click', () => setActiveSkill(skill.id));
        palette.appendChild(pill);
    });
}

function setActiveSkill(skillId) {
    state.activeSkillId = skillId;
    renderPalette();
    // Tint the Mark Start button with the active skill's color so the labeler
    // can see what color the next segment will get.
    const ms = document.getElementById('btn-mark-start');
    const skill = SKILLS.find(s => s.id === skillId);
    if (ms && skill) {
        ms.style.borderLeft = `4px solid ${skill.color}`;
        const dot = ms.querySelector('i.fa-circle');
        if (dot) dot.style.color = skill.color;
    }
}

document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
    // Use e.code so Shift+1 doesn't get reported as "!" on US keyboards.
    // e.code for "1" is always "Digit1" regardless of shift state.
    const m = /^Digit([1-9])$/.exec(e.code);
    if (!m) return;
    const n = parseInt(m[1], 10);
    if (n < 1 || n > SKILLS.length) return;
    e.preventDefault();
    const targetSkill = SKILLS[n - 1].id;

    if (e.shiftKey) {
        // Shift+1-5: reassign the selected segment's skill (Update operation)
        const sel = state.segments.find(s => s.id === state.selectedId);
        if (!sel) {
            showToast('选中一个片段先 (select a segment first)', 'error');
            return;
        }
        if (sel.skill_id === targetSkill) return;
        if (typeof pushUndoSnapshot === 'function') pushUndoSnapshot();
        sel.skill_id = targetSkill;
        renderLanes();
        renderSegmentList();
        setDirty(true);
        showToast(`Changed selected segment to ${targetSkill}`, 'success');
        return;
    }

    // Plain 1-5: set the active skill (for the next segment created)
    setActiveSkill(targetSkill);
    // Brief flash on the activated pill so keyboard activation registers
    // visually, not just via the .active ring transition.
    const pill = palette.querySelectorAll('.skill-pill')[n - 1];
    if (pill) {
        pill.classList.add('flash');
        setTimeout(() => pill.classList.remove('flash'), 240);
    }
});

renderPalette();
console.log('embodied.js: palette ready');

// ----------------------------------------------------------------------------
// Timeline strip — segment lanes (SVG), thumb strip (CSS sprite), gripper (SVG)
// ----------------------------------------------------------------------------

const lanesSvg = document.getElementById('timeline-lanes');
const playheadEl = document.getElementById('timeline-playhead');
const gripperSvg = document.getElementById('gripper-plot');
const gripperError = document.getElementById('gripper-error');

state.segments = [];   // populated in T10
state.selectedId = null;

function totalFrames() { return frameOf(video.duration || 0); }
function frameToPct(f) {
    const total = totalFrames();
    return total > 0 ? (f / total) * 100 : 0;
}

function renderLanes() {
    lanesSvg.innerHTML = '';
    const totalF = totalFrames();
    if (!totalF) return;
    // Greedy lane assignment: first lane where this segment doesn't overlap.
    const lanes = [];
    state.segments.forEach(seg => {
        let laneIdx = lanes.findIndex(L =>
            L.every(s => s.end_frame <= seg.start_frame || s.start_frame >= seg.end_frame)
        );
        if (laneIdx === -1) { lanes.push([]); laneIdx = lanes.length - 1; }
        lanes[laneIdx].push(seg);
        seg._lane = laneIdx;
    });
    const laneCount = Math.max(1, lanes.length);
    const laneHeight = 24;
    lanesSvg.setAttribute('height', laneCount * laneHeight + 8);
    state.segments.forEach(seg => {
        const skill = SKILLS.find(s => s.id === seg.skill_id) || SKILLS[SKILLS.length - 1];
        const x = frameToPct(seg.start_frame);
        const w = frameToPct(seg.end_frame - seg.start_frame);
        const y = seg._lane * laneHeight + 4;
        const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect.setAttribute('x', x + '%');
        rect.setAttribute('y', y);
        rect.setAttribute('width', w + '%');
        rect.setAttribute('height', laneHeight - 4);
        rect.setAttribute('rx', 4);
        rect.setAttribute('fill', skill.color);
        rect.setAttribute('fill-opacity', '0.85');
        rect.classList.add('timeline-segment');
        rect.dataset.segId = String(seg.id);   // used by edge-drag handler
        if (seg.id === state.selectedId) rect.classList.add('selected');
        // Accessibility: assistive tech reads each segment with skill + range.
        const dur = ((seg.end_frame - seg.start_frame) / VIDEO_FPS).toFixed(2);
        rect.setAttribute('role', 'button');
        rect.setAttribute('aria-label', `${seg.skill_id} segment, frames ${seg.start_frame} to ${seg.end_frame}, ${dur} seconds. Click to select. Drag edges to resize.`);
        rect.setAttribute('tabindex', '0');
        rect.addEventListener('click', (e) => {
            e.stopPropagation();
            state.selectedId = seg.id;
            video.currentTime = timeOfFrame(seg.start_frame);
            renderLanes();
        });
        lanesSvg.appendChild(rect);
        // Label text inside the rect if wide enough
        if (w > 6) {
            const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            text.setAttribute('x', (x + 0.3) + '%');
            text.setAttribute('y', y + 14);
            text.setAttribute('fill', 'white');
            text.setAttribute('font-size', '10');
            text.setAttribute('font-family', 'IBM Plex Mono, monospace');
            text.textContent = seg.skill_id;
            lanesSvg.appendChild(text);
        }
    });
}

// Click anywhere on the empty lane SVG seeks the video.
lanesSvg.addEventListener('click', (e) => {
    if (e.target.tagName === 'rect' || e.target.tagName === 'text') return;
    const rect = lanesSvg.getBoundingClientRect();
    const pct = (e.clientX - rect.left) / rect.width;
    if (isFinite(video.duration)) {
        video.currentTime = Math.max(0, Math.min(video.duration, pct * video.duration));
    }
});

// Gold reference lane — semi-transparent, dashed-outline rects on a separate
// SVG above the user's lanes. Loaded once at startup; never editable.
// GOLD_SEGMENTS is also exposed as a module-level array for IoU scoring.
let GOLD_SEGMENTS = [];
async function loadGold() {
    const goldSvg = document.getElementById('gold-lane');
    if (!goldSvg) return;
    try {
        const r = await fetch('assets/embodied/gold_segments.json');
        if (!r.ok) return;
        const golds = await r.json();
        GOLD_SEGMENTS = golds;
        renderGoldLane(golds);
        // Re-render the segment list so IoU badges appear if segments are
        // loaded before gold (race).
        if (typeof renderSegmentList === 'function') renderSegmentList();
    } catch (e) {
        // Silently fail — gold reference is a demo aid, not a requirement
    }
}

// ----------------------------------------------------------------------------
// Temporal IoU — exactly the same definition the LeRobot fork uses in
// src/lerobot/quality/temporal_iou.py temporal_iou(): intersection /
// union of two frame ranges. 0 if disjoint, 1 if identical, in between
// otherwise. The whole point of the spec.
// ----------------------------------------------------------------------------
function temporalIou(a, b) {
    const inter = Math.max(0, Math.min(a.end_frame, b.end_frame) - Math.max(a.start_frame, b.start_frame));
    if (inter === 0) return 0;
    const union = (a.end_frame - a.start_frame) + (b.end_frame - b.start_frame) - inter;
    return union > 0 ? inter / union : 0;
}

// Match each user segment to the best-IoU gold segment with the same skill_id.
// Returns Map<userSegId, { gold, iou }>. Spec §5.1 uses Hungarian for true
// optimality; for the typical case of ≤1 user segment per skill, greedy
// best-match is identical and cheaper.
function computeIouMatches() {
    const matches = new Map();
    state.segments.forEach(u => {
        const candidates = GOLD_SEGMENTS.filter(g => g.skill_id === u.skill_id);
        if (candidates.length === 0) {
            matches.set(u.id, { gold: null, iou: 0 });
            return;
        }
        let bestIou = 0, bestGold = candidates[0];
        candidates.forEach(g => {
            const iou = temporalIou(u, g);
            if (iou > bestIou) { bestIou = iou; bestGold = g; }
        });
        matches.set(u.id, { gold: bestGold, iou: bestIou });
    });
    return matches;
}

function iouBadgeClass(iou, hasGold) {
    if (!hasGold) return 'bg-zinc-700/40 text-zinc-500 ring-zinc-700';
    if (iou >= 0.7) return 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/40';
    if (iou >= 0.5) return 'bg-amber-500/15 text-amber-300 ring-amber-500/40';
    return 'bg-red-500/15 text-red-300 ring-red-500/40';
}

// Header summary: how many user segments meet the IoU≥0.7 threshold + avg IoU.
// Hidden when there's no gold or no user segments yet.
function renderIouSummary() {
    const el = document.getElementById('iou-summary');
    if (!el) return;
    if (!state.segments.length || !GOLD_SEGMENTS.length) {
        el.classList.add('hidden');
        return;
    }
    const matches = computeIouMatches();
    const ious = Array.from(matches.values()).filter(m => m.gold).map(m => m.iou);
    const aboveThreshold = ious.filter(iou => iou >= 0.7).length;
    const total = state.segments.length;
    const avg = ious.length ? ious.reduce((s, v) => s + v, 0) / ious.length : 0;
    const avgCls = avg >= 0.7 ? 'text-emerald-300'
                  : avg >= 0.5 ? 'text-amber-300'
                  : 'text-red-300';
    el.classList.remove('hidden');
    el.innerHTML = `
        <span class="text-zinc-500">vs gold:</span>
        <span class="text-light font-medium">${aboveThreshold}/${total}</span>
        <span class="text-zinc-600 text-[10px]">above IoU ≥ 0.7</span>
        <span class="text-zinc-700">·</span>
        <span class="${avgCls} font-medium">avg ${avg.toFixed(2)}</span>
    `;
}

function renderGoldLane(golds) {
    const goldSvg = document.getElementById('gold-lane');
    if (!goldSvg || !golds || !golds.length) return;
    goldSvg.innerHTML = '';
    const total = totalFrames() || golds[golds.length - 1].end_frame;
    golds.forEach(g => {
        const skill = SKILLS.find(s => s.id === g.skill_id) || SKILLS[SKILLS.length - 1];
        const x = (g.start_frame / total) * 100;
        const w = ((g.end_frame - g.start_frame) / total) * 100;
        const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect.setAttribute('x', x + '%');
        rect.setAttribute('y', 2);
        rect.setAttribute('width', w + '%');
        rect.setAttribute('height', 18);
        rect.setAttribute('rx', 4);
        rect.setAttribute('fill', skill.color);
        rect.setAttribute('fill-opacity', '0.18');
        rect.setAttribute('stroke', skill.color);
        rect.setAttribute('stroke-opacity', '0.55');
        rect.setAttribute('stroke-width', '1');
        rect.setAttribute('stroke-dasharray', '3 2');
        rect.setAttribute('role', 'img');
        rect.setAttribute('aria-label', `Gold reference: ${g.skill_id}, frames ${g.start_frame} to ${g.end_frame}. ${g.instruction_text || ''}`);
        // Tooltip on hover
        const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
        title.textContent = `${g.skill_id} · ${g.start_frame}–${g.end_frame} · ${g.instruction_text || ''}`;
        rect.appendChild(title);
        goldSvg.appendChild(rect);
        // Label text
        if (w > 4) {
            const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            text.setAttribute('x', (x + 0.4) + '%');
            text.setAttribute('y', 14);
            text.setAttribute('fill', skill.color);
            text.setAttribute('font-size', '9');
            text.setAttribute('font-family', 'IBM Plex Mono, monospace');
            text.setAttribute('opacity', '0.85');
            text.setAttribute('pointer-events', 'none');
            text.textContent = g.skill_id;
            goldSvg.appendChild(text);
        }
    });
}

async function loadGripper() {
    try {
        const r = await fetch('assets/embodied/demo_episode.gripper.json');
        if (!r.ok) throw new Error('fetch failed');
        const arr = await r.json();
        renderGripper(arr);
    } catch (e) {
        gripperError.classList.remove('hidden');
    }
}

function renderGripper(arr) {
    if (!arr.length) { gripperError.classList.remove('hidden'); return; }
    const min = Math.min(...arr);
    const max = Math.max(...arr);
    const range = (max - min) || 1;
    gripperSvg.innerHTML = '';
    const W = 1000, H = 32;
    gripperSvg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    gripperSvg.setAttribute('preserveAspectRatio', 'none');
    let d = '';
    arr.forEach((v, i) => {
        const x = (i / (arr.length - 1 || 1)) * W;
        const y = H - ((v - min) / range) * (H - 2) - 1;
        d += (i === 0 ? 'M' : 'L') + x.toFixed(1) + ',' + y.toFixed(1) + ' ';
    });
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', '#0ea5e9');
    path.setAttribute('stroke-width', '1.5');
    gripperSvg.appendChild(path);
}

function updatePlayhead() {
    const pct = frameToPct(frameOf(video.currentTime || 0));
    playheadEl.style.left = pct + '%';
    renderPendingGhost();
}

// Ghost rect on the lanes SVG showing the in-progress segment from
// state.pendingStart to the current playhead. Industry-standard affordance
// (ATLAS, VIA): the labeler sees exactly what span S/S would commit before
// they release. Removed when no segment is open.
function renderPendingGhost() {
    let g = document.getElementById('pending-ghost');
    if (state.pendingStart === null) {
        if (g) g.remove();
        return;
    }
    const curFrame = frameOf(video.currentTime || 0);
    const lo = Math.min(state.pendingStart, curFrame);
    const hi = Math.max(state.pendingStart, curFrame);
    if (!g) {
        g = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        g.id = 'pending-ghost';
        g.setAttribute('y', 4);
        g.setAttribute('height', 20);
        g.setAttribute('rx', 4);
        g.setAttribute('stroke-width', 1.5);
        g.setAttribute('stroke-dasharray', '4 3');
        g.setAttribute('pointer-events', 'none');
        lanesSvg.appendChild(g);
    }
    const skill = SKILLS.find(s => s.id === state.activeSkillId);
    g.setAttribute('x', frameToPct(lo) + '%');
    g.setAttribute('width', Math.max(0.3, frameToPct(hi - lo)) + '%');
    g.setAttribute('fill', skill.color);
    g.setAttribute('fill-opacity', '0.25');
    g.setAttribute('stroke', skill.color);
}
video.addEventListener('timeupdate', updatePlayhead);

// Sprite dimensions — match scripts/prep_embodied_demo.py SPRITE_FPS + SPRITE_TILES.
const SPRITE_TILES = 30;
const SPRITE_FPS = 2;
const SPRITE_TILE_W = 128;  // px per tile in sprite.png
let spriteTilesUsed = SPRITE_TILES;

video.addEventListener('loadedmetadata', () => {
    renderLanes();
    updatePlayhead();
    loadGold();   // now that totalFrames is known, render the gold lane
    // Crop the thumbnail sprite to only show tiles that have content.
    // Math.floor — better to slightly clip the last tile (no black showing) than
    // to round up and let the trailing black peek through.
    spriteTilesUsed = Math.max(1, Math.floor(video.duration * SPRITE_FPS));
    if (spriteTilesUsed < SPRITE_TILES) {
        const sprite = document.getElementById('thumb-strip');
        if (sprite) sprite.style.backgroundSize = `${(SPRITE_TILES / spriteTilesUsed) * 100}% 100%`;
    }
});

// Scrub-bar hover preview: floating frame thumbnail follows the cursor.
// Uses the same sprite-sheet (one tile per 0.5s) for zero extra network cost.
const scrubPreview = document.getElementById('scrub-preview');
const scrubPreviewTime = document.getElementById('scrub-preview-time');
scrubBar.addEventListener('mousemove', (e) => {
    if (!isFinite(video.duration)) return;
    const rect = scrubBar.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const tileIdx = Math.min(spriteTilesUsed - 1, Math.floor(pct * spriteTilesUsed));
    // Pull the right tile out of the sprite into the 128px window.
    scrubPreview.style.backgroundPosition = `-${tileIdx * SPRITE_TILE_W}px 0`;
    scrubPreview.style.backgroundSize = 'auto 100%';
    scrubPreview.style.left = (e.clientX - rect.left) + 'px';
    scrubPreviewTime.textContent = (pct * video.duration).toFixed(2) + 's';
    scrubPreview.classList.remove('hidden');
});
scrubBar.addEventListener('mouseleave', () => scrubPreview.classList.add('hidden'));

loadGripper();
console.log('embodied.js: timeline ready');

// ----------------------------------------------------------------------------
// Segment creation: keyboard S toggle, buttons, click-and-drag on timeline
// ----------------------------------------------------------------------------

const btnMarkStart = document.getElementById('btn-mark-start');
const btnMarkEnd = document.getElementById('btn-mark-end');
const segmentStatus = document.getElementById('segment-status');

state.pendingStart = null;   // null or frame number while a segment is open
state.nextId = 1;
state.dirty = false;         // true when local segments differ from last save

const dirtyBadge = document.getElementById('dirty-badge');
const saveHint = document.getElementById('save-hint');
const AUTOSAVE_DEBOUNCE_MS = 1500;
let autoSaveTimer = null;
const DIRTY_BADGE_DEFAULT_HTML = dirtyBadge.innerHTML;

function setDirty(d) {
    state.dirty = d;
    if (d) {
        dirtyBadge.classList.remove('hidden');
        dirtyBadge.innerHTML = DIRTY_BADGE_DEFAULT_HTML;
        saveHint.classList.remove('hidden');
        scheduleAutoSave();
    } else {
        dirtyBadge.classList.add('hidden');
        saveHint.classList.add('hidden');
        if (autoSaveTimer) { clearTimeout(autoSaveTimer); autoSaveTimer = null; }
    }
}

// Debounced auto-save: every mutation calls setDirty(true) which schedules
// a save after AUTOSAVE_DEBOUNCE_MS of no further edits. If a segment is
// in-progress (S pressed but not yet closed), retry once it's closed so we
// never persist half-states.
function scheduleAutoSave() {
    if (autoSaveTimer) clearTimeout(autoSaveTimer);
    autoSaveTimer = setTimeout(() => {
        autoSaveTimer = null;
        if (state.pendingStart !== null) {
            scheduleAutoSave();
            return;
        }
        if (state.dirty) saveAll({ auto: true });
    }, AUTOSAVE_DEBOUNCE_MS);
}

// Now that btn-mark-start exists, apply the initial active-skill tint.
setActiveSkill(state.activeSkillId);

function showToast(msg, kind = 'info') {
    const container = document.getElementById('toast-container');
    const t = document.createElement('div');
    const color = kind === 'error' ? 'bg-red-600'
                : kind === 'success' ? 'bg-emerald-600'
                : 'bg-zinc-700';
    t.className = `${color} text-white text-sm px-4 py-2 rounded shadow-lg`;
    t.textContent = msg;
    container.appendChild(t);
    setTimeout(() => t.remove(), 3000);
}

function getAnnotatorId() {
    let id = localStorage.getItem('embodied.annotator_id');
    if (!id) {
        id = crypto.randomUUID();
        localStorage.setItem('embodied.annotator_id', id);
    }
    return id;
}

function commitSegment(start, end, skillId) {
    const seg = {
        id: state.nextId++,
        annotator_id: getAnnotatorId(),
        episode_index: 0,
        start_frame: start,
        end_frame: end,
        skill_id: skillId,
        success: null,
    };
    state.segments.push(seg);
    renderLanes();
    renderPendingGhost();   // clear the ghost overlay
    if (typeof renderSegmentList === 'function') renderSegmentList();
    if (typeof setDirty === 'function') setDirty(true);
    // Quality-of-life: jump playhead to end+1 so the next segment can start
    // immediately. Saves the labeler one manual scrub between back-to-back
    // segments — the dominant pattern when labeling a full trajectory.
    const next = Math.min(totalFrames(), end + 1);
    if (isFinite(video.duration)) video.currentTime = timeOfFrame(next);
    showToast(`Added ${skillId} [${start}, ${end})`, 'success');
}

function toggleSegment() {
    const curFrame = frameOf(video.currentTime || 0);
    if (state.pendingStart === null) {
        // Open new segment
        state.pendingStart = curFrame;
        btnMarkStart.classList.add('hidden');
        btnMarkEnd.classList.remove('hidden');
        const skill = SKILLS.find(s => s.id === state.activeSkillId);
        segmentStatus.classList.remove('hidden');
        segmentStatus.innerHTML = `
            <i class="fa fa-circle text-accent" style="animation: pulse 1.5s ease-in-out infinite;"></i>
            <span>Segment <span style="color:${skill.color}">${skill.id}</span> open at frame <span class="text-light">${curFrame}</span> — scrub to end and press <kbd class="px-1 bg-zinc-800 ring-1 ring-zinc-700 rounded text-zinc-300">S</kbd></span>
        `;
        renderPendingGhost();
    } else {
        // Close
        const start = state.pendingStart;
        const end = curFrame;
        state.pendingStart = null;
        btnMarkStart.classList.remove('hidden');
        btnMarkEnd.classList.add('hidden');
        segmentStatus.classList.add('hidden');
        segmentStatus.textContent = '';
        if (end <= start) {
            showToast('终点必须晚于起点 (end must be > start)', 'error');
            renderPendingGhost();   // clear stale ghost on invalid close
            return;
        }
        commitSegment(start, end, state.activeSkillId);
    }
}

btnMarkStart.addEventListener('click', toggleSegment);
btnMarkEnd.addEventListener('click', toggleSegment);

document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        toggleSegment();
    }
});

// ----------------------------------------------------------------------------
// Edge-drag on committed segments: cursor within EDGE_ZONE of left/right edge
// starts resizing that boundary. Anywhere else within the rect = click-to-select
// (handled by the rect's own click listener in renderLanes).
// ----------------------------------------------------------------------------
let edgeDrag = null;
const EDGE_ZONE = 8;  // pixels

lanesSvg.addEventListener('mousedown', (e) => {
    if (e.target.tagName !== 'rect') return;
    if (!e.target.classList.contains('timeline-segment')) return;
    const segId = parseInt(e.target.dataset.segId, 10);
    const seg = state.segments.find(s => s.id === segId);
    if (!seg) return;
    const r = e.target.getBoundingClientRect();
    const nearLeft = e.clientX < r.left + EDGE_ZONE;
    const nearRight = e.clientX > r.right - EDGE_ZONE;
    if (nearLeft || nearRight) {
        if (typeof pushUndoSnapshot === 'function') pushUndoSnapshot();
        edgeDrag = { seg, side: nearLeft ? 'start' : 'end' };
        document.body.style.cursor = 'ew-resize';
        e.preventDefault();
        e.stopPropagation();   // prevent click-to-select from firing
    }
});

// Cursor feedback when hovering near a segment edge
lanesSvg.addEventListener('mousemove', (e) => {
    if (edgeDrag) return;
    if (e.target.tagName !== 'rect' || !e.target.classList.contains('timeline-segment')) return;
    const r = e.target.getBoundingClientRect();
    const nearEdge = e.clientX < r.left + EDGE_ZONE || e.clientX > r.right - EDGE_ZONE;
    e.target.style.cursor = nearEdge ? 'ew-resize' : 'pointer';
});

// During edge drag: update segment boundary from cursor X
window.addEventListener('mousemove', (e) => {
    if (!edgeDrag) return;
    const lanesRect = lanesSvg.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - lanesRect.left) / lanesRect.width));
    const frame = Math.round(pct * totalFrames());
    const { seg, side } = edgeDrag;
    if (side === 'start') {
        seg.start_frame = Math.max(0, Math.min(seg.end_frame - 1, frame));
    } else {
        seg.end_frame = Math.max(seg.start_frame + 1, Math.min(totalFrames(), frame));
    }
    // Visual feedback: scrub the video to follow the dragged edge.
    if (isFinite(video.duration)) video.currentTime = timeOfFrame(frame);
    renderLanes();
});

// End edge drag — final commit + cleanup
window.addEventListener('mouseup', () => {
    if (!edgeDrag) return;
    renderSegmentList();
    setDirty(true);
    document.body.style.cursor = '';
    edgeDrag = null;
});

// ----------------------------------------------------------------------------
// Click-and-drag on empty timeline space = third creation path.
// A drag of ≥2 frames commits a new segment with the active skill.
// ----------------------------------------------------------------------------
let drag = null;
lanesSvg.addEventListener('mousedown', (e) => {
    if (e.target.tagName === 'rect' || e.target.tagName === 'text') return;
    if (edgeDrag) return;   // edge-drag wins if it's already active
    const rect = lanesSvg.getBoundingClientRect();
    const pct = (e.clientX - rect.left) / rect.width;
    const startFrame = Math.round(pct * totalFrames());
    drag = { startFrame, startX: e.clientX };
});
window.addEventListener('mouseup', (e) => {
    if (!drag) return;
    const rect = lanesSvg.getBoundingClientRect();
    const pct = (e.clientX - rect.left) / rect.width;
    const endFrame = Math.round(pct * totalFrames());
    if (Math.abs(endFrame - drag.startFrame) >= 2) {
        commitSegment(
            Math.min(drag.startFrame, endFrame),
            Math.max(drag.startFrame, endFrame),
            state.activeSkillId,
        );
    }
    drag = null;
});

console.log('embodied.js: segment creation ready');

// ----------------------------------------------------------------------------
// Segment list panel — inline edit, success toggle, delete, click-to-seek
// ----------------------------------------------------------------------------

const segmentListEl = document.getElementById('segment-list');
const segCount = document.getElementById('seg-count');

function renderSegmentList() {
    segCount.textContent = `(${state.segments.length})`;
    renderIouSummary();
    if (state.segments.length === 0) {
        segmentListEl.innerHTML = `
            <div class="empty-state flex flex-col items-center justify-center py-8 text-zinc-500">
                <div class="w-12 h-12 mb-3 rounded-full bg-zinc-800/60 ring-1 ring-zinc-700 flex items-center justify-center text-zinc-600">
                    <i class="fa fa-pencil-square-o text-xl"></i>
                </div>
                <p class="text-sm">还没有片段</p>
                <p class="text-xs text-zinc-600 mt-1">
                    按 <kbd class="px-1.5 py-0.5 bg-zinc-800 ring-1 ring-zinc-700 rounded text-zinc-300">S</kbd>
                    在视频上标记起点和终点
                </p>
            </div>
        `;
        return;
    }
    const iouMatches = computeIouMatches();
    segmentListEl.innerHTML = '';
    // Sort by start_frame for display; mutating state.segments order would mess with .id sequencing
    const sorted = state.segments.slice().sort((a, b) => a.start_frame - b.start_frame);
    sorted.forEach(seg => {
        const skill = SKILLS.find(s => s.id === seg.skill_id) || SKILLS[SKILLS.length - 1];
        const row = document.createElement('div');
        const selRing = seg.id === state.selectedId ? 'bg-zinc-800 ring-1 ring-accent' : '';
        row.className = `flex items-center gap-3 px-3 py-2 rounded hover:bg-zinc-800 cursor-pointer ${selRing}`;
        const successIcon = seg.success === true ? '✓' : seg.success === false ? '✗' : '—';
        const successColor = seg.success === true ? 'text-emerald-500' : seg.success === false ? 'text-red-500' : 'text-zinc-600';
        const skillOptions = SKILLS.map(s =>
            `<option value="${s.id}" ${s.id === seg.skill_id ? 'selected' : ''}>${s.id}</option>`
        ).join('');
        row.innerHTML = `
            <span class="inline-block w-3 h-3 rounded-full flex-shrink-0" style="background:${skill.color}"></span>
            <select data-action="change-skill"
                    class="skill-select bg-transparent text-sm w-24 px-1.5 py-0.5 rounded
                           hover:bg-zinc-800 focus:bg-zinc-800
                           focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent
                           cursor-pointer transition border-none appearance-none"
                    title="Change skill — Shift+1–5 also works when this segment is selected">
                ${skillOptions}
            </select>
            <span class="font-mono text-xs text-zinc-400 tabular-nums">
                <input type="number" data-field="start_frame" value="${seg.start_frame}" class="w-14 bg-transparent border-b border-zinc-700 focus:border-accent outline-none text-right">
                →
                <input type="number" data-field="end_frame" value="${seg.end_frame}" class="w-14 bg-transparent border-b border-zinc-700 focus:border-accent outline-none text-right">
            </span>
            <span class="ml-2 font-mono text-xs text-zinc-500 tabular-nums">
                · ${((seg.end_frame - seg.start_frame) / VIDEO_FPS).toFixed(2)}s
                <span class="text-zinc-600">(${seg.end_frame - seg.start_frame}f)</span>
            </span>
            ${(() => {
                const m = iouMatches.get(seg.id);
                if (!m) return '';
                const cls = iouBadgeClass(m.iou, !!m.gold);
                const tip = m.gold
                    ? `vs gold ${m.gold.skill_id} [${m.gold.start_frame}, ${m.gold.end_frame}): IoU = ${m.iou.toFixed(3)}`
                    : `No gold reference for ${seg.skill_id}`;
                const label = m.gold ? `IoU ${m.iou.toFixed(2)}` : 'no gold';
                return `<span class="ml-2 px-2 py-0.5 rounded-full text-[10px] font-mono font-medium ring-1 ${cls}" title="${tip}">${label}</span>`;
            })()}
            <button data-action="toggle-success" class="ml-2 w-7 h-7 flex items-center justify-center rounded text-sm ${successColor} hover:bg-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition" title="success / fail / unknown">
                ${successIcon}
            </button>
            <button data-action="delete" class="ml-auto w-7 h-7 flex items-center justify-center rounded text-zinc-500 hover:bg-zinc-700 hover:text-red-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition" title="Delete">
                <i class="fa fa-times"></i>
            </button>
        `;
        // Click row → seek + select (but not when clicking on input or button)
        row.addEventListener('click', (e) => {
            if (e.target.tagName === 'INPUT' || e.target.closest('button')) return;
            state.selectedId = seg.id;
            video.currentTime = timeOfFrame(seg.start_frame);
            renderLanes();
            renderSegmentList();
        });
        // Inline edits on start/end
        row.querySelectorAll('input[data-field]').forEach(inp => {
            inp.addEventListener('change', () => {
                const field = inp.dataset.field;
                const val = parseInt(inp.value, 10);
                if (isNaN(val) || val < 0) { inp.value = seg[field]; return; }
                const prev = seg[field];
                seg[field] = val;
                if (seg.start_frame >= seg.end_frame) {
                    showToast('起点必须早于终点', 'error');
                    seg[field] = prev;   // revert
                    inp.value = prev;
                    return;
                }
                renderLanes();
                renderSegmentList();
                setDirty(true);
            });
        });
        // Success toggle: cycles null → true → false → null
        // Change skill via dropdown
        row.querySelector('[data-action="change-skill"]').addEventListener('change', (e) => {
            const newSkill = e.target.value;
            if (newSkill === seg.skill_id) return;
            pushUndoSnapshot?.();
            seg.skill_id = newSkill;
            renderLanes();
            renderSegmentList();
            setDirty(true);
            showToast(`Changed to ${newSkill}`, 'success');
        });
        // Stop propagation so clicking the select doesn't trigger row click (seek)
        row.querySelector('[data-action="change-skill"]').addEventListener('click', (e) => {
            e.stopPropagation();
        });

        row.querySelector('[data-action="toggle-success"]').addEventListener('click', (e) => {
            e.stopPropagation();
            seg.success = seg.success === null ? true
                        : seg.success === true ? false
                        : null;
            renderSegmentList();
            setDirty(true);
        });
        // Delete
        row.querySelector('[data-action="delete"]').addEventListener('click', (e) => {
            e.stopPropagation();
            pushUndoSnapshot?.();   // capture for Z-undo if available
            state.segments = state.segments.filter(s => s.id !== seg.id);
            if (state.selectedId === seg.id) state.selectedId = null;
            renderLanes();
            renderSegmentList();
            setDirty(true);
            showToast(`Deleted ${seg.skill_id} — 按 Z 撤销 (press Z to undo)`);
        });
        segmentListEl.appendChild(row);
    });
}

renderSegmentList();
console.log('embodied.js: segment list ready');

// ----------------------------------------------------------------------------
// Save / Load via backend at http://127.0.0.1:8001
// ----------------------------------------------------------------------------

const saveBtn = document.getElementById('save-btn');
const EPISODE_ID = 'demo_episode';
const API_BASE = 'http://127.0.0.1:8001';

async function saveAll({ auto = false } = {}) {
    const annotator_id = getAnnotatorId();
    const segments = state.segments.map(s => ({
        annotator_id: s.annotator_id,
        episode_index: s.episode_index,
        start_frame: s.start_frame,
        end_frame: s.end_frame,
        skill_id: s.skill_id,
        success: s.success,
    }));
    // Loading state:
    //   - Manual save: prominent button-spinner so the click registers
    //   - Auto-save:   quiet badge swap so the labeler isn't interrupted
    const origBtnHTML = saveBtn.innerHTML;
    if (!auto) {
        saveBtn.disabled = true;
        saveBtn.classList.add('opacity-70', 'cursor-not-allowed');
        saveBtn.innerHTML = '<i class="fa fa-spinner fa-spin mr-2"></i>保存中…';
    } else {
        dirtyBadge.innerHTML = `
            <i class="fa fa-spinner fa-spin text-amber-300"></i>
            自动保存中… Auto-saving
        `;
    }
    try {
        const r = await fetch(`${API_BASE}/api/embodied/segments`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ episode_id: EPISODE_ID, annotator_id, segments }),
        });
        if (!r.ok) {
            const txt = await r.text();
            showToast(`${auto ? '自动保存' : '保存'}失败: ${r.status} ${txt.slice(0, 80)}`, 'error');
            if (auto) dirtyBadge.innerHTML = DIRTY_BADGE_DEFAULT_HTML;
            return;
        }
        const data = await r.json();
        if (!auto) {
            showToast(`已保存 ${data.written} 个片段`, 'success');
        }
        // setDirty(false) hides the badge + clears the auto-save timer
        setDirty(false);
    } catch (e) {
        showToast(`${auto ? '自动保存' : '保存'}失败：后端无响应 (${e.message})`, 'error');
        if (auto) dirtyBadge.innerHTML = DIRTY_BADGE_DEFAULT_HTML;
    } finally {
        if (!auto) {
            saveBtn.disabled = false;
            saveBtn.classList.remove('opacity-70', 'cursor-not-allowed');
            saveBtn.innerHTML = origBtnHTML;
        }
    }
}

async function loadExisting() {
    const annotator_id = getAnnotatorId();
    try {
        const r = await fetch(`${API_BASE}/api/embodied/segments?episode_id=${EPISODE_ID}&annotator_id=${annotator_id}`);
        if (!r.ok) return;
        const segs = await r.json();
        // Tag each loaded segment with a fresh client id (server doesn't track ids)
        state.segments = segs.map(s => ({ ...s, id: state.nextId++ }));
        renderLanes();
        renderSegmentList();
        setDirty(false);   // freshly loaded = pristine
        if (segs.length) showToast(`已加载 ${segs.length} 个保存的片段`);
    } catch (e) {
        showToast(`无法加载已保存段 (${e.message})`, 'error');
    }
}

// ⌘S / Ctrl+S — natural save shortcut. preventDefault stops the browser
// Save-Page dialog from intercepting.
document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if ((e.metaKey || e.ctrlKey) && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        saveAll();
    }
});

// Protect unsaved work on navigation. Browsers show their own dialog; we just
// trigger it by setting returnValue when state.dirty.
window.addEventListener('beforeunload', (e) => {
    if (state.dirty) {
        e.preventDefault();
        e.returnValue = '';   // required by some browsers to trigger the prompt
    }
});

saveBtn.addEventListener('click', saveAll);

loadExisting();
console.log('embodied.js: save/load ready');

// ----------------------------------------------------------------------------
// Hotkey overlay + remaining shortcuts: Q/E nav, [/] nudge, Backspace delete, Z undo
// ----------------------------------------------------------------------------

const helpBtn = document.getElementById('help-btn');
const helpOverlay = document.getElementById('help-overlay');
const helpClose = document.getElementById('help-close');

helpBtn.addEventListener('click', () => helpOverlay.classList.remove('hidden'));
helpClose.addEventListener('click', () => helpOverlay.classList.add('hidden'));
helpOverlay.addEventListener('click', (e) => {
    if (e.target === helpOverlay) helpOverlay.classList.add('hidden');
});

// Reset Demo: clear annotator id + any saved segments for that uuid, reload.
// Lives in the help overlay because that's where presenters naturally look.
const resetDemoBtn = document.getElementById('reset-demo');
if (resetDemoBtn) {
    resetDemoBtn.addEventListener('click', async () => {
        const ann = localStorage.getItem('embodied.annotator_id');
        // Best-effort cleanup on the backend (empty list = no-op file, but
        // server still writes a file; leaving it is fine for a demo)
        localStorage.removeItem('embodied.annotator_id');
        location.reload();
    });
}

// Undo stack: each entry is a snapshot of state.segments (deep clone)
state.undoStack = [];

function pushUndoSnapshot() {
    state.undoStack.push(JSON.parse(JSON.stringify(state.segments)));
    if (state.undoStack.length > 50) state.undoStack.shift();
}

// Wrap commitSegment to push an undo snapshot BEFORE adding
const _origCommit = commitSegment;
commitSegment = function (start, end, skillId) {
    pushUndoSnapshot();
    _origCommit(start, end, skillId);
};

function selectedSegment() {
    return state.segments.find(s => s.id === state.selectedId);
}

function nudgeEdge(side, delta) {
    const seg = selectedSegment();
    if (!seg) return;
    pushUndoSnapshot();
    if (side === 'left') {
        seg.start_frame = Math.max(0, seg.start_frame + delta);
    } else {
        seg.end_frame = Math.max(seg.start_frame + 1, seg.end_frame + delta);
    }
    renderLanes();
    renderSegmentList();
    setDirty(true);
}

function jumpSegment(dir) {
    const sorted = state.segments.slice().sort((a, b) => a.start_frame - b.start_frame);
    if (!sorted.length) return;
    const cur = frameOf(video.currentTime || 0);
    let target;
    if (dir > 0) {
        target = sorted.find(s => s.start_frame > cur) || sorted[0];
    } else {
        target = sorted.slice().reverse().find(s => s.start_frame < cur) || sorted[sorted.length - 1];
    }
    state.selectedId = target.id;
    video.currentTime = timeOfFrame(target.start_frame);
    renderLanes();
    renderSegmentList();
}

function deleteSelected() {
    const seg = selectedSegment();
    if (!seg) return;
    pushUndoSnapshot();
    state.segments = state.segments.filter(s => s.id !== seg.id);
    state.selectedId = null;
    renderLanes();
    renderSegmentList();
    setDirty(true);
    showToast(`Deleted ${seg.skill_id} — 按 Z 撤销 (press Z to undo)`);
}

function undo() {
    if (!state.undoStack.length) {
        showToast('Nothing to undo');
        return;
    }
    state.segments = state.undoStack.pop();
    state.selectedId = null;
    renderLanes();
    renderSegmentList();
    setDirty(true);
}

document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    // ? toggles overlay. Note: Shift+/ produces "?" on US keyboards.
    if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault();
        helpOverlay.classList.toggle('hidden');
    } else if (e.key === 'Escape') {
        helpOverlay.classList.add('hidden');
    } else if (e.key === 'q' || e.key === 'Q') {
        e.preventDefault(); jumpSegment(-1);
    } else if (e.key === 'e' || e.key === 'E') {
        e.preventDefault(); jumpSegment(1);
    } else if (e.key === '[') {
        e.preventDefault(); nudgeEdge('left', e.shiftKey ? -10 : -1);
    } else if (e.key === ']') {
        e.preventDefault(); nudgeEdge('right', e.shiftKey ? 10 : 1);
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault(); deleteSelected();
    } else if ((e.key === 'z' || e.key === 'Z') && !e.metaKey && !e.ctrlKey) {
        e.preventDefault(); undo();
    }
});

console.log('embodied.js: all hotkeys ready');
