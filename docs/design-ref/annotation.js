/* =============================================================================
   Annotation Platform — interaction engine
   Playback runs on a JS rAF loop (state-driven, always renders); CSS motion is
   hover/press only, so nothing depends on a frozen animation clock.
   ============================================================================= */
'use strict';
const TOTAL = 240, FPS = 30;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

const segments = [
  { id: 'approach', name: '接近', start: 0,   end: 78,  color: 'var(--seg-a)' },
  { id: 'grasp',    name: '抓取', start: 78,  end: 138, color: 'var(--seg-b)' },
  { id: 'lift',     name: '抬起', start: 138, end: 188, color: 'var(--seg-c)' },
  { id: 'place',    name: '放置', start: 188, end: 240, color: 'var(--seg-d)' },
];
const events = [{ frame: 165, type: 'slip', label: '滑移恢复' }];
// bbox keyframes [frame, x%, y%, w%, h%] — simulated tracked object
const bboxKf = [
  [0,   58, 56, 26, 30],
  [78,  47, 52, 31, 35],
  [138, 45, 50, 31, 35],
  [188, 43, 22, 28, 33],
  [240, 17, 30, 28, 33],
];
const queue = [
  { id: 'episode-000041', status: 'done',     frames: 212 },
  { id: 'episode-000042', status: 'review',   frames: 240 },
  { id: 'episode-000043', status: 'review',   frames: 198 },
  { id: 'episode-000044', status: 'progress', frames: 305 },
  { id: 'episode-000045', status: 'rework',   frames: 176 },
  { id: 'episode-000046', status: 'review',   frames: 264 },
  { id: 'episode-000047', status: 'review',   frames: 221 },
  { id: 'episode-000048', status: 'done',     frames: 190 },
];
const statusMap = {
  review:   ['s-review', '待复核'],
  progress: ['s-progress', '进行中'],
  done:     ['s-done', '已通过'],
  rework:   ['s-rework', '返工'],
};

const state = { cur: 0, playing: false, speed: 1, sel: 'episode-000042', filter: 'all', tab: 'labels' };

/* --------------------------------- queue --------------------------------- */
function renderQueue() {
  const list = $('#q-list');
  const items = queue.filter(q => state.filter === 'all' ? true : q.status === state.filter);
  list.innerHTML = items.map(q => {
    const [cls, txt] = statusMap[q.status];
    return `<div class="q-item ${q.id === state.sel ? 'sel' : ''}" data-id="${q.id}">
      <div class="q-thumb"><span class="pf">${q.frames}f</span></div>
      <div class="q-meta"><div class="id">${q.id.replace('episode-', 'ep·')}</div>
        <div class="sub"><span class="dot ${cls}"></span>${txt}</div></div>
    </div>`;
  }).join('');
  $$('.q-item', list).forEach(el => el.addEventListener('click', () => {
    state.sel = el.dataset.id;
    $('#stage-ep').textContent = el.dataset.id;
    $('#t-crumb').innerHTML = 'warehouse-pick-v1 / <span class="mono">' + el.dataset.id + '</span>';
    seek(0); renderQueue(); window.flashSave('已切换片段');
  }));
}

/* ------------------------------- timeline -------------------------------- */
function renderTimeline() {
  const pct = f => (f / TOTAL) * 100;
  $('#lane-seg').innerHTML = segments.map(s =>
    `<div class="seg-block" data-id="${s.id}" style="left:${pct(s.start)}%;width:${pct(s.end - s.start)}%;background:${s.color}">
      <span class="lab">${s.name}</span></div>`).join('');
  $('#lane-event').innerHTML = events.map(e =>
    `<div class="ev-mark" data-frame="${e.frame}" title="${e.label} · 帧${e.frame}" style="left:${pct(e.frame)}%"></div>`).join('');
  let ticks = '';
  for (let f = 0; f <= TOTAL; f += 30) {
    const maj = f % 60 === 0;
    ticks += `<div class="tick ${maj ? 'maj' : ''}" style="left:${pct(f)}%">${maj ? `<span class="n">${f}</span>` : ''}</div>`;
  }
  $('#ticks').innerHTML = ticks;
  $$('#lane-seg .seg-block').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation();
    const s = segments.find(x => x.id === b.dataset.id);
    seek(s.start + 1); window.flashSave('已定位分段');
  }));
  $$('.ev-mark').forEach(m => m.addEventListener('click', e => { e.stopPropagation(); seek(+m.dataset.frame); }));
}

/* ----------------------------- segment list ------------------------------ */
function renderSegList() {
  $('#seglist').innerHTML = segments.map(s => {
    const dur = ((s.end - s.start) / FPS).toFixed(1);
    return `<div class="seg-row" data-id="${s.id}">
      <div class="bar" style="background:${s.color}"></div>
      <div><div class="nm">${s.name}</div><div class="rg">帧 ${String(s.start).padStart(3,'0')} – ${String(s.end).padStart(3,'0')}</div></div>
      <div class="dur">${dur}s<small>${s.end - s.start} 帧</small></div>
    </div>`;
  }).join('');
  $$('#seglist .seg-row').forEach(r => r.addEventListener('click', () => {
    const s = segments.find(x => x.id === r.dataset.id);
    seek(s.start + 1);
  }));
}

/* ----------------------------- frame render ------------------------------ */
function bboxAt(f) {
  for (let i = 0; i < bboxKf.length - 1; i++) {
    const [f0, ...a] = bboxKf[i], [f1, ...b] = bboxKf[i + 1];
    if (f >= f0 && f <= f1) {
      const t = (f - f0) / (f1 - f0 || 1);
      return a.map((v, k) => lerp(v, b[k], t));
    }
  }
  const last = bboxKf[bboxKf.length - 1]; return last.slice(1);
}
function curSeg(f) { return segments.find(s => f >= s.start && f < s.end) || segments[segments.length - 1]; }

function render() {
  const f = state.cur, fi = Math.round(f);
  // readouts
  $('#rd-frame').textContent = String(fi).padStart(3, '0');
  $('#cap-frame').textContent = String(fi).padStart(3, '0');
  const sec = f / FPS;
  $('#rd-tc').textContent = `${String(Math.floor(sec / 60)).padStart(2,'0')}:${(sec % 60).toFixed(1).padStart(4,'0')}`;
  // playhead + scrubtip
  const p = (f / TOTAL) * 100;
  $('#playhead').style.left = p + '%';
  // bbox + grip
  const [x, y, w, h] = bboxAt(f);
  const bbox = $('#bbox'), grip = $('#grip');
  bbox.style.cssText += `;left:${x}%;top:${y}%;width:${w}%;height:${h}%`;
  grip.style.cssText += `;left:${x + w / 2 - 2}%;top:${y - 4}%`;
  // active segment highlight (timeline + list)
  const cs = curSeg(fi).id;
  $$('#lane-seg .seg-block').forEach(b => b.classList.toggle('sel', b.dataset.id === cs));
  $$('#seglist .seg-row').forEach(r => r.classList.toggle('sel', r.dataset.id === cs));
  // event proximity → tint danger on bbox briefly
  const nearEv = events.some(e => Math.abs(e.frame - fi) < 4);
  bbox.style.borderColor = nearEv ? 'var(--danger)' : 'var(--acc)';
}

/* ------------------------------- playback -------------------------------- */
/* Timer-driven (not rAF): advances on wall-clock, so playback runs even when
   the compositor throttles rAF. dt keeps speed accurate regardless of jitter. */
let timer = null, last = 0;
function tick() {
  if (!state.playing) return;
  const now = performance.now();
  if (!last) last = now;
  const dt = Math.min((now - last) / 1000, 0.1); last = now;
  state.cur += FPS * state.speed * dt;
  if (state.cur >= TOTAL) { state.cur = TOTAL; setPlaying(false); render(); return; }
  render();
}
function setPlaying(on) {
  state.playing = on; last = 0;
  $('#canvas').classList.toggle('playing', on);
  $('#playicon').setAttribute('d', on ? 'M7 5h3v14H7zM14 5h3v14h-3z' : 'M8 5v14l11-7z');
  clearInterval(timer);
  if (on) { if (state.cur >= TOTAL) state.cur = 0; timer = setInterval(tick, 33); }
}
function seek(f) { state.cur = clamp(f, 0, TOTAL); render(); }

/* --------------------------- keyframe stepping --------------------------- */
const boundaries = [...new Set(segments.flatMap(s => [s.start, s.end]))].sort((a, b) => a - b);
function step(dir) {
  const f = Math.round(state.cur);
  if (dir < 0) { const prev = [...boundaries].reverse().find(b => b < f); seek(prev ?? 0); }
  else { const nxt = boundaries.find(b => b > f); seek(nxt ?? TOTAL); }
}

/* ------------------------------ scrub on track --------------------------- */
function bindTrack() {
  const track = $('#track'), tip = $('#scrubtip');
  const ratio = e => clamp((e.clientX - track.getBoundingClientRect().left) / track.clientWidth, 0, 1);
  let dragging = false;
  const apply = e => seek(Math.round(ratio(e) * TOTAL));
  track.addEventListener('mousedown', e => { dragging = true; setPlaying(false); apply(e); });
  window.addEventListener('mousemove', e => {
    if (dragging) apply(e);
    const r = track.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top - 30 && e.clientY <= r.bottom) {
      const f = Math.round(ratio(e) * TOTAL);
      tip.style.left = (f / TOTAL * 100) + '%'; tip.textContent = '帧 ' + f;
    }
  });
  window.addEventListener('mouseup', () => dragging = false);
}

/* --------------------------------- tabs ---------------------------------- */
function moveInk() {
  const on = $('.ins-tab.on'), ink = $('#ins-ink'), wrap = $('#ins-tabs');
  const r = on.getBoundingClientRect(), rw = wrap.getBoundingClientRect();
  ink.style.left = (r.left - rw.left) + 'px';
  ink.style.width = r.width + 'px';
}
function bindTabs() {
  $$('.ins-tab').forEach(t => t.addEventListener('click', () => {
    $$('.ins-tab').forEach(x => x.classList.toggle('on', x === t));
    state.tab = t.dataset.tab; moveInk();
    $('#labels-view').style.display = state.tab === 'labels' ? '' : 'none';
    $('#task-view').style.display = state.tab === 'task' ? '' : 'none';
    $('#activity-view').style.display = state.tab === 'activity' ? '' : 'none';
  }));
}

/* ------------------------- extra views (task/activity) ------------------- */
function buildViews() {
  const body = $('#ins-body');
  // wrap existing sections into labels-view
  const labels = document.createElement('div'); labels.id = 'labels-view';
  while (body.firstChild) labels.appendChild(body.firstChild);
  body.appendChild(labels);
  // task view
  const task = document.createElement('div'); task.id = 'task-view'; task.style.display = 'none';
  task.innerHTML = `<div class="sec"><div class="sec-h">片段信息</div>
    <div class="seglist">
      ${[['数据集','warehouse-pick-v1'],['机器人','mobile_manipulator'],['采集单元','warehouse-a'],['帧 / 帧率','240 · 30fps'],['负责人','operator-a'],['创建','2 小时前']]
        .map(([k,v])=>`<div class="seg-row" style="cursor:default;grid-template-columns:1fr auto"><div class="nm" style="font-weight:500;color:var(--ink-2)">${k}</div><div class="dur" style="color:var(--ink)">${v}</div></div>`).join('')}
    </div></div>`;
  body.appendChild(task);
  // activity view
  const act = document.createElement('div'); act.id = 'activity-view'; act.style.display = 'none';
  const feed = [['operator-a','打开片段进行标注','刚刚'],['system','自动追踪生成目标框','3 分钟前'],['ml-eng-b','标记滑移恢复事件 @帧165','12 分钟前'],['operator-a','创建轨迹分段 ×4','18 分钟前'],['system','导入完成 · 240 帧','2 小时前']];
  act.innerHTML = `<div class="sec"><div class="sec-h">活动轨迹</div>
    <div class="seglist">${feed.map(([w,t,a])=>`<div class="seg-row" style="cursor:default"><div class="bar" style="background:var(--acc)"></div>
      <div><div class="nm" style="font-weight:500">${w}</div><div class="rg" style="font-family:var(--font);color:var(--ink-2)">${t}</div></div>
      <div class="dur" style="color:var(--ink-4)">${a}</div></div>`).join('')}</div></div>`;
  body.appendChild(act);
}

/* save / toast live in app.js (shared shell): window.flashSave / window.toast */

/* ------------------------------- bindings -------------------------------- */
function bind() {
  $('#b-play').addEventListener('click', () => setPlaying(!state.playing));
  $('#bigplay').addEventListener('click', () => setPlaying(true));
  $('#b-prev').addEventListener('click', () => step(-1));
  $('#b-next').addEventListener('click', () => step(1));
  $$('#speed button').forEach(b => b.addEventListener('click', () => {
    state.speed = +b.dataset.x; $$('#speed button').forEach(x => x.classList.toggle('on', x === b));
  }));
  $$('.q-filter button').forEach(b => b.addEventListener('click', () => {
    state.filter = b.dataset.filter; $$('.q-filter button').forEach(x => x.classList.toggle('on', x === b)); renderQueue();
  }));
  $$('.vchip[data-layer]').forEach(b => b.addEventListener('click', () => {
    b.classList.toggle('on');
    const layer = b.dataset.layer;
    if (layer === 'bbox') $('#bbox').style.display = b.classList.contains('on') ? '' : 'none';
    if (layer === 'grip') $('#grip').style.display = b.classList.contains('on') ? '' : 'none';
    if (layer === 'depth') $('#frameimg').style.filter = b.classList.contains('on') ? 'hue-rotate(150deg) saturate(1.5) contrast(1.05)' : '';
  }));
  $$('#ttype button').forEach(b => b.addEventListener('click', () => {
    $$('#ttype button').forEach(x => x.classList.toggle('on', x === b)); window.flashSave();
  }));
  $$('#successtoggle button').forEach(b => b.addEventListener('click', () => {
    $$('#successtoggle button').forEach(x => x.classList.remove('on'));
    b.classList.add('on'); window.flashSave('结果已记录');
  }));
  $('#grounding').addEventListener('input', () => window.flashSave());
  $('#addseg').addEventListener('click', () => window.toast('在时间轴上拖拽以新建分段', true));
  $('#b-pass').addEventListener('click', () => { window.flashSave(); window.toast('已通过 · 进入下一片段'); });
  $('#b-rework').addEventListener('click', () => window.toast('已退回返工', true));
  $('#qcol').addEventListener('click', () => $('#anno').classList.toggle('q-collapsed'));
  // keyboard — only while the annotation module is active
  window.addEventListener('keydown', e => {
    if (!$('#m-annotation').classList.contains('on')) return;
    if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
    if (e.code === 'Space') { e.preventDefault(); setPlaying(!state.playing); }
    else if (e.code === 'ArrowLeft') { e.preventDefault(); step(-1); }
    else if (e.code === 'ArrowRight') { e.preventDefault(); step(1); }
    else if (e.key === 'i' || e.key === 'I') window.toast('已设入点 @帧 ' + Math.round(state.cur));
    else if (e.key === 'o' || e.key === 'O') window.toast('已设出点 @帧 ' + Math.round(state.cur));
    else if (e.code === 'Enter') { window.flashSave(); window.toast('已通过 · 进入下一片段'); }
  });
  window.addEventListener('resize', moveInk);
}

/* --------------------------------- init ---------------------------------- */
function initAnno() {
  renderQueue(); renderTimeline(); renderSegList(); buildViews(); bind(); bindTabs(); bindTrack();
  seek(0);
  // place ink without an initial slide
  const ink = $('#ins-ink'); ink.style.transition = 'none'; moveInk();
  requestAnimationFrame(() => requestAnimationFrame(() => ink.style.transition = ''));
  window.annoOnShow = moveInk;   // router calls this when the module becomes visible
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initAnno);
else initAnno();
