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
    if (video.paused) { video.play(); btnPlay.innerHTML = '<i class="fa fa-pause"></i>'; }
    else { video.pause(); btnPlay.innerHTML = '<i class="fa fa-play"></i>'; }
}

video.addEventListener('loadedmetadata', updateTimeUI);
video.addEventListener('timeupdate', updateTimeUI);
video.addEventListener('error', () => {
    video.classList.add('opacity-0');
    videoError.classList.remove('hidden');
});

btnPlay.addEventListener('click', togglePlay);
btnBack10.addEventListener('click', () => stepFrame(-10));
btnBack1.addEventListener('click', () => stepFrame(-1));
btnFwd1.addEventListener('click', () => stepFrame(1));
btnFwd10.addEventListener('click', () => stepFrame(10));

scrubBar.addEventListener('click', (e) => {
    const rect = scrubBar.getBoundingClientRect();
    const pct = (e.clientX - rect.left) / rect.width;
    if (isFinite(video.duration)) {
        video.currentTime = Math.max(0, Math.min(video.duration, pct * video.duration));
    }
});

document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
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
        pill.className = 'skill-pill flex items-center gap-2 rounded-full px-3 py-1.5 text-sm bg-zinc-800 hover:bg-zinc-700';
        pill.dataset.skillId = skill.id;
        pill.setAttribute('role', 'radio');
        pill.setAttribute('aria-checked', String(skill.id === state.activeSkillId));
        if (skill.id === state.activeSkillId) pill.classList.add('active');
        pill.innerHTML = `
            <span class="font-mono text-xs text-zinc-500">${idx + 1}</span>
            <span class="inline-block w-2.5 h-2.5 rounded-full" style="background:${skill.color}"></span>
            <span>${skill.label}</span>
        `;
        pill.addEventListener('click', () => setActiveSkill(skill.id));
        palette.appendChild(pill);
    });
}

function setActiveSkill(skillId) {
    state.activeSkillId = skillId;
    renderPalette();
}

document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    const n = parseInt(e.key, 10);
    if (n >= 1 && n <= SKILLS.length) {
        e.preventDefault();
        setActiveSkill(SKILLS[n - 1].id);
    }
});

renderPalette();
console.log('embodied.js: palette ready');
