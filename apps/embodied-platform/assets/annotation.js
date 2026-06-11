/* =============================================================================
   具身平台运营台 — Annotation episode-viewer engine
   Ported from docs/design-ref/annotation.js into the SPA. Wrapped in an IIFE so
   its internals never leak into — or collide with — the shared data-layer scope
   (embodied-platform.js declares its own top-level `const state`; this engine
   uses `player` and reads the global `state.data` for the live queue). Playback
   is timer-driven (always renders); CSS motion stays hover/press only.

   Wiring to the preserved data layer:
   • Queue is fed from live `state.data.annotation_tasks` (each task mapped to its
     episode), falling back to the demo episode list when the collection is empty.
   • Selecting a queue item updates the topbar crumb + stage label (escaped).
   • The inspector 通过 button keeps its static `data-action="save-annotation"`
     (for RBAC-disable only); its click is bound here and stops propagation so the
     shell's delegated handler does NOT double-save — passAndAdvance is the single
     save owner. The Enter key dispatches the same save and advances only when the
     save lands. window.toast / window.flashSave are the shared shell.
   ============================================================================= */
(function initAnnotationEngine() {
  'use strict';

  // Shared helpers from embodied-platform.js (same classic-script global scope).
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const esc = (v) => (typeof escapeHtml === 'function'
    ? escapeHtml(v)
    : String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;'));
  const toast = (text, warn) => { if (window.toast) window.toast(text, warn); };
  const flashSave = (msg) => { if (window.flashSave) window.flashSave(msg); };

  // TOTAL/FPS are per-episode now (mutable): the synthetic demo keeps 240/30, a
  // real-media episode reassigns these to media.frames/media.fps in selectEpisode.
  // Every existing reference reads the live binding, so the synthetic path needs
  // no edits — it just keeps the defaults below.
  let TOTAL = 240, FPS = 30;
  const SYN_TOTAL = 240, SYN_FPS = 30;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  // Skill VOCABULARY only (id/name/color), keyed by number keys 1-4. These are
  // no longer pre-filled segments — they are the palette a labeler authors with.
  const SKILLS = [
    { id: 'approach', name: '接近', color: 'var(--seg-a)' },
    { id: 'grasp',    name: '抓取', color: 'var(--seg-b)' },
    { id: 'lift',     name: '抬起', color: 'var(--seg-c)' },
    { id: 'place',    name: '放置', color: 'var(--seg-d)' },
  ];
  const skillById = (id) => SKILLS.find((s) => s.id === id) || SKILLS[0];
  // User-authored trajectory segments — MUTABLE, seeded empty per episode. Each
  // committed segment carries {start,end,skill_id} plus the vocab name/color/id
  // so the existing renderers (which read s.name/s.color/s.id) work unchanged.
  let segments = [];
  // Synthetic event + bbox keyframes — stage decoration only (no real video
  // backend), kept verbatim from the ref; not authored data.
  const events = [{ frame: 165, type: 'slip', label: '滑移恢复' }];
  const bboxKf = [
    [0,   58, 56, 26, 30],
    [78,  47, 52, 31, 35],
    [138, 45, 50, 31, 35],
    [188, 43, 22, 28, 33],
    [240, 17, 30, 28, 33],
  ];

  // Demo queue — used only when live state.data.annotation_tasks is empty.
  const demoQueue = [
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
  // Backend annotation-task status -> queue display status (the data layer uses
  // open/review/accepted/rework; the viewer renders the four design states).
  const BACKEND_STATUS = { review: 'review', open: 'progress', accepted: 'done', rework: 'rework' };
  const FILTER_LABELS = { all: '全部', review: '待复核', rework: '返工' };

  // Playback + view state (renamed from the ref's `state` to avoid colliding
  // with the data layer's top-level `const state`).
  const player = { cur: 0, playing: false, speed: 1, sel: 'episode-000042', filter: 'all', tab: 'labels', activeSkill: 'approach', markIn: null, media: null, frameMode: false };

  // Real-media episodes loaded from media/manifest.json at init (PREPENDED to the
  // queue). Each carries a `.media` object {video,fps,frames,dataset,robot,task,
  // gold,width,height}; selecting one enters MEDIA MODE (native <video> playback).
  // Empty until the async fetch resolves — the synthetic demo is the fallback.
  let mediaEpisodes = [];
  const mediaById = (id) => mediaEpisodes.find((m) => m.id === id) || null;
  // Frame-sequence helpers: a media episode with a framesDir is annotated frame-by-
  // frame from extracted images (f000.jpg .. f{frames-1}.jpg) instead of <video> —
  // frame-accurate and codec-independent (renders in any browser, incl. headless).
  const framePath = (media, idx) => `${media.framesDir}/f${String(idx).padStart(3, '0')}.jpg`;
  function preloadFrames(media) {
    if (!media || !media.framesDir) return;
    for (let i = 0; i < media.frames; i++) { const im = new Image(); im.src = framePath(media, i); }
  }

  /* ----------------------------- live queue model -------------------------- */
  // Map live annotation_tasks to queue rows; fall back to the demo list when the
  // collection is empty (or state isn't loaded yet at first synchronous render).
  function buildQueue() {
    const data = (typeof state !== 'undefined' && state && state.data) ? state.data : null;
    const tasks = data && Array.isArray(data.annotation_tasks) ? data.annotation_tasks : [];
    // Real-media episodes are PREPENDED to whichever base queue is active (live
    // tasks or the synthetic demo fallback) so they sit on top of 任务队列.
    const base = (() => {
      if (!tasks.length) return demoQueue;
      const episodes = data && Array.isArray(data.episodes) ? data.episodes : [];
      return tasks.map((t) => {
        const epId = t.episode_id || t.id || 'episode';
        const ep = episodes.find((e) => e.episode_id === epId || e.id === epId);
        const labels = Array.isArray(t.labels) ? t.labels : [];
        const lastLabel = labels.length ? Math.max(...labels.map((l) => Number(l.end_frame) || 0)) : 0;
        const frames = Number(ep && ep.frame_count) || t.label_count && lastLabel || lastLabel || SYN_TOTAL;
        return {
          id: String(epId),
          status: BACKEND_STATUS[t.status] || 'review',
          frames,
          dataset: t.dataset_id || t.dataset_name || 'warehouse-pick-v1',
          assignee: t.assignee || '未分配',
        };
      });
    })();
    const media = mediaEpisodes.map((m) => ({
      id: m.id,
      status: BACKEND_STATUS[m.status] || 'review',
      frames: m.frames,
      dataset: m.dataset,
      assignee: m.robot || 'media',
      media: m,
    }));
    return [...media, ...base];
  }

  /* --------------------------------- queue --------------------------------- */
  function queueCounts(queue) {
    return queue.reduce((acc, q) => {
      acc.all += 1;
      acc[q.status] = (acc[q.status] || 0) + 1;
      return acc;
    }, { all: 0, review: 0, progress: 0, done: 0, rework: 0 });
  }

  function queueProgress(q) {
    if (q.status === 'done') return 100;
    if (q.status === 'rework') return 34;
    if (q.status === 'progress') return 56;
    return 72;
  }

  function queueDataset(q) {
    return q.dataset || q.media?.dataset || 'warehouse-pick-v1';
  }

  function queueAssignee(q) {
    return q.assignee || q.media?.robot || 'operator-a';
  }

  function queueDuration(q) {
    const fps = Number(q.media?.fps || SYN_FPS) || SYN_FPS;
    const frames = Number(q.frames) || 0;
    return frames ? `${(frames / fps).toFixed(1)}s` : '—';
  }

  function renderQueueChrome(queue, visibleCount) {
    const counts = queueCounts(queue);
    $$('.q-filter button').forEach((button) => {
      const key = button.dataset.filter;
      button.innerHTML = `${esc(FILTER_LABELS[key] || key)} <span>${counts[key] || 0}</span>`;
    });
    const summary = $('#q-summary');
    if (!summary) return;
    const current = queue.find((q) => q.id === player.sel);
    const currentText = current ? (current.id.startsWith('episode-') ? current.id.replace('episode-', 'ep·') : current.id) : '未选择';
    summary.innerHTML = `<div><b>${esc(String(visibleCount))}</b><span>当前视图</span></div>
      <div><b>${esc(String(counts.review || 0))}</b><span>待复核</span></div>
      <div><b>${esc(currentText)}</b><span>当前片段</span></div>`;
  }

  function renderQueue() {
    const list = $('#q-list');
    if (!list) return;
    const queue = buildQueue();
    // Keep selection valid against the current queue. A vanished selection is a
    // real re-selection: delegate to selectEpisode (which resets segments/markIn so
    // the save field + authored segments can't desync onto the new episode) and
    // bail — selectEpisode re-renders the queue with the now-valid selection.
    if (!queue.some((q) => q.id === player.sel) && queue.length) {
      selectEpisode(queue[0].id);
      return;
    }
    // Live data can land AFTER start() bound TOTAL from the synchronous demo
    // fallback (e.g. 240) — for a still-present, non-media episode whose real
    // frame_count now differs, rebind the timeline scale ONLY (no input/status/
    // segment changes, so it is safe on every annoSync; a no-op once in sync). This
    // closes the residual hole where an auto-selected live episode kept the demo's
    // TOTAL and let an authored end_frame exceed the backend frame_count.
    const curRow = queue.find((q) => q.id === player.sel);
    if (curRow && !curRow.media && Number(curRow.frames) && Number(curRow.frames) !== TOTAL) {
      TOTAL = Number(curRow.frames);
      recomputeBoundaries();
      renderTimeline();
      const totEl = $('.tl-read .tot'); if (totEl) totEl.textContent = '/' + TOTAL;
      const resEl = $('.stage-top .res'); if (resEl) resEl.textContent = `RGB · 640×480 · 30fps · ${TOTAL}f`;
    }
    const count = $('#q-count');
    if (count) count.textContent = String(queue.length);
    const items = queue.filter((q) => (player.filter === 'all' ? true : q.status === player.filter));
    renderQueueChrome(queue, items.length);
    if (!items.length) {
      list.innerHTML = '<div class="q-empty">队列暂无匹配片段</div>';
      return;
    }
    list.innerHTML = items.map((q) => {
      const [cls, txt] = statusMap[q.status] || statusMap.review;
      const display = q.id.startsWith('episode-') ? q.id.replace('episode-', 'ep·') : q.id;
      const pct = queueProgress(q);
      return `<div class="q-item q-item--${esc(q.status)} ${q.id === player.sel ? 'sel' : ''}" data-id="${esc(q.id)}">
        <div class="q-thumb"><span class="q-thumb__scan"></span><span class="pf">${esc(q.frames)}f</span></div>
        <div class="q-meta">
          <div class="q-row"><div class="id">${esc(display)}</div><span class="q-status ${cls}">${esc(txt)}</span></div>
          <div class="sub"><span>${esc(queueDataset(q))}</span><span>${esc(queueAssignee(q))}</span><span>${esc(queueDuration(q))}</span></div>
          <div class="q-progress" aria-label="处理进度"><span style="width:${pct}%"></span></div>
        </div>
      </div>`;
    }).join('');
    $$('.q-item', list).forEach((el) => el.addEventListener('click', () => {
      selectEpisode(el.dataset.id);
    }));
  }

  // Selecting an episode updates the stage label + topbar crumb. The id is live
  // server data now, so it is escaped (stage-ep via textContent, crumb mono span
  // built from an escaped string) — never raw-interpolated into innerHTML.
  function selectEpisode(epId) {
    player.sel = epId;
    // Fresh episode starts with an EMPTY authored-segment set — no segments
    // leak across episodes, and the pending mark-in is cleared.
    segments = [];
    player.markIn = null;
    segSeq = 0;
    // Always pause + reset whatever was driving playback before switching so a
    // running synthetic timer or a playing <video> never bleeds into the next
    // episode (Req 6: clean media↔synthetic and media↔media resets).
    setPlaying(false);
    applyEpisodeMode(epId);
    recomputeBoundaries();
    renderTimeline();
    renderSegList();
    renderActiveSkill();
    seek(0);
    renderQueue();
    flashSave('已切换片段');
  }

  // Resolve the right playback mode for an episode and apply it. A media episode
  // (in the manifest) enters MEDIA MODE; everything else enters SYNTHETIC MODE with
  // the episode's REAL per-row frame count (from buildQueue, derived from
  // ep.frame_count) so the synthetic TOTAL never exceeds the backend frame_count
  // (which would let an authored end_frame trip a 422). Resets the save-form status
  // select to its default so it never bleeds across episodes (Fix #5).
  function applyEpisodeMode(epId) {
    const media = mediaById(epId);
    player.media = media;
    if (media) enterMediaMode(media);
    else {
      const row = buildQueue().find((q) => q.id === epId);
      enterSyntheticMode(epId, row ? row.frames : SYN_TOTAL);
    }
    const st = document.getElementById('annotation-status'); if (st) st.value = 'review';
  }

  // SYNTHETIC MODE — the original demo: synthetic overlays visible, warehouse-pick
  // crumb/res line restored (so switching BACK from a media episode never leaves
  // stale media text behind). TOTAL is the episode's real frame count (passed in
  // from applyEpisodeMode) so an authored segment can never exceed it; FPS keeps
  // the synthetic default.
  function enterSyntheticMode(epId, frames) {
    TOTAL = Number(frames) || SYN_TOTAL; FPS = SYN_FPS;
    player.frameMode = false;
    const vid = $('#real-frame'); if (vid) { try { vid.pause(); } catch (_) {} vid.removeAttribute('src'); vid.load && vid.load(); vid.style.display = 'none'; }
    const rfImg = $('#real-frame-img'); if (rfImg) { rfImg.style.display = 'none'; rfImg.removeAttribute('src'); }
    const fi = $('#frameimg'); if (fi) fi.style.display = '';
    const bbox = $('#bbox'); if (bbox) bbox.style.display = $('.vchip[data-layer="bbox"]') && $('.vchip[data-layer="bbox"]').classList.contains('on') ? '' : 'none';
    const grip = $('#grip'); if (grip) grip.style.display = $('.vchip[data-layer="grip"]') && $('.vchip[data-layer="grip"]').classList.contains('on') ? '' : 'none';
    const grain = $('.grain'); if (grain) grain.style.display = '';
    const stageEp = $('#stage-ep'); if (stageEp) stageEp.textContent = epId;
    const res = $('.stage-top .res'); if (res) res.textContent = `RGB · 640×480 · 30fps · ${TOTAL}f`;
    const annoDs = $('#annotation-dataset'); if (annoDs) annoDs.value = 'warehouse-pick-v1';
    const annoEp = $('#annotation-episode'); if (annoEp) annoEp.value = epId;
    const tot = $('.tl-read .tot'); if (tot) tot.textContent = '/' + TOTAL;
    const crumb = $('#t-crumb');
    if (crumb) crumb.innerHTML = 'warehouse-pick-v1 / <span class="mono">' + esc(epId) + '</span>';
  }

  // MEDIA MODE — drive playback from a native <video>. Per-episode TOTAL/FPS,
  // hide the synthetic overlays, point #real-frame at the episode video, update
  // the stage/crumb/save-context to the real dataset+episode, and (if present)
  // load the gold reference segments onto the timeline.
  function enterMediaMode(media) {
    TOTAL = Number(media.frames) || SYN_TOTAL;
    FPS = Number(media.fps) || SYN_FPS;
    const fi = $('#frameimg'); if (fi) fi.style.display = 'none';
    const grain = $('.grain'); if (grain) grain.style.display = 'none';
    const bbox = $('#bbox'); if (bbox) bbox.style.display = 'none';
    const grip = $('#grip'); if (grip) grip.style.display = 'none';
    const vid = $('#real-frame');
    const img = $('#real-frame-img');
    if (media.framesDir) {
      // FRAME-SEQUENCE mode: timer-driven <img> at the playhead. Renders in any
      // browser (no video decoder needed) and is frame-accurate for labeling.
      player.frameMode = true;
      if (vid) { try { vid.pause(); } catch (_) {} vid.style.display = 'none'; }
      if (img) { img.style.display = ''; img.src = framePath(media, 0); }
      preloadFrames(media);
    } else {
      // VIDEO mode: the native <video> is the clock (used where a decoder exists).
      player.frameMode = false;
      if (img) img.style.display = 'none';
      if (vid) {
        vid.style.display = '';
        vid.playbackRate = player.speed;
        if (vid.getAttribute('src') !== media.video) { vid.src = media.video; vid.load(); }
        try { vid.currentTime = 0; } catch (_) {}
      }
    }
    const stageEp = $('#stage-ep'); if (stageEp) stageEp.textContent = media.id;
    const res = $('.stage-top .res');
    if (res) res.textContent = `${media.width}×${media.height} · ${media.fps}fps · ${media.frames}f · ${media.dataset}`;
    const annoDs = $('#annotation-dataset'); if (annoDs) annoDs.value = media.dataset;
    const annoEp = $('#annotation-episode'); if (annoEp) annoEp.value = media.id;
    const tot = $('.tl-read .tot'); if (tot) tot.textContent = '/' + TOTAL;
    const crumb = $('#t-crumb');
    if (crumb) crumb.innerHTML = esc(media.dataset) + ' / <span class="mono">' + esc(media.id) + '</span>';
    // Reference segments: if media.gold, fetch + load as the starting segments so
    // the annotator sees them on the timeline + seglist; else start from scratch.
    if (media.gold) loadGoldSegments(media);
  }

  // Fetch the gold reference and map it to the authored-segment shape. The
  // ORIGINAL skill_id is preserved on the segment (carried into the save
  // payload) even when it isn't in the local SKILLS vocab — skillById only
  // supplies a display name/color fallback. Guarded against a stale episode
  // switch (only applies if this media episode is still selected).
  function loadGoldSegments(media) {
    fetch(media.gold).then((r) => (r.ok ? r.json() : [])).then((gold) => {
      if (player.sel !== media.id || !Array.isArray(gold)) return;
      segments = gold.map((g) => {
        const sk = skillById(g.skill_id);
        return {
          id: `s${++segSeq}`,
          name: sk.name,
          color: sk.color,
          skill_id: g.skill_id || sk.id,
          start: Number(g.start_frame) || 0,
          end: Number(g.end_frame) || 0,
        };
      });
      recomputeBoundaries();
      renderTimeline();
      renderSegList();
      render();
    }).catch(() => {});
  }

  /* ------------------------------- timeline -------------------------------- */
  function renderTimeline() {
    const laneSeg = $('#lane-seg');
    if (!laneSeg) return;
    const pct = (f) => (f / TOTAL) * 100;
    laneSeg.innerHTML = segments.map((s) =>
      `<div class="seg-block" data-id="${s.id}" style="left:${pct(s.start)}%;width:${pct(s.end - s.start)}%;background:${s.color}">
        <span class="lab">${s.name}</span></div>`).join('');
    $('#lane-event').innerHTML = events.map((e) =>
      `<div class="ev-mark" data-frame="${e.frame}" title="${e.label} · 帧${e.frame}" style="left:${pct(e.frame)}%"></div>`).join('');
    // One tick per second (FPS frames), major every two seconds — scales to the
    // per-episode FPS/TOTAL so short real clips still get meaningful ticks.
    let ticks = '';
    const step = Math.max(1, Math.round(FPS));
    for (let f = 0; f <= TOTAL; f += step) {
      const maj = f % (step * 2) === 0;
      ticks += `<div class="tick ${maj ? 'maj' : ''}" style="left:${pct(f)}%">${maj ? `<span class="n">${f}</span>` : ''}</div>`;
    }
    $('#ticks').innerHTML = ticks;
    $$('#lane-seg .seg-block').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      const s = segments.find((x) => x.id === b.dataset.id);
      seek(s.start + 1); flashSave('已定位分段');
    }));
    $$('.ev-mark').forEach((m) => m.addEventListener('click', (e) => { e.stopPropagation(); seek(+m.dataset.frame); }));
  }

  /* ----------------------------- segment list ------------------------------ */
  function renderSegList() {
    const mount = $('#seglist');
    if (!mount) return;
    if (!segments.length) {
      mount.innerHTML = '<div class="seg-empty">按 I 设入点、O 设出点新建分段，然后点选每段的标签为其打标</div>';
      return;
    }
    mount.innerHTML = segments.map((s) => {
      const dur = ((s.end - s.start) / FPS).toFixed(1);
      // Each segment carries clickable label chips — click one to set/change THIS
      // segment's label (skill). The active label is highlighted.
      const chips = SKILLS.map((sk) =>
        `<button type="button" class="seg-chip ${sk.id === s.skill_id ? 'on' : ''}" data-seg="${s.id}" data-skill="${sk.id}" style="--c:${sk.color}" title="标注为 ${esc(sk.name)}">${esc(sk.name)}</button>`
      ).join('');
      return `<div class="seg-row" data-id="${s.id}">
        <div class="bar" style="background:${s.color}"></div>
        <div>
          <div class="nm">${esc(s.name)}</div>
          <div class="rg">帧 ${String(s.start).padStart(3, '0')} – ${String(s.end).padStart(3, '0')}</div>
          <div class="seg-chips">${chips}</div>
        </div>
        <div class="dur">${dur}s<small>${s.end - s.start} 帧</small></div>
      </div>`;
    }).join('');
    // Click a label chip -> (re)label THIS segment. stopPropagation so it does not
    // also trigger the row's seek.
    $$('#seglist .seg-chip').forEach((c) => c.addEventListener('click', (e) => {
      e.stopPropagation();
      relabelSegment(c.dataset.seg, c.dataset.skill);
    }));
    // Clicking the row body still seeks to the segment.
    $$('#seglist .seg-row').forEach((r) => r.addEventListener('click', () => {
      const s = segments.find((x) => x.id === r.dataset.id);
      if (s) seek(s.start + 1);
    }));
  }

  // Assign / change the label (skill) of a specific segment — per-segment labeling.
  // Updates skill_id (carried verbatim into the save payload via annoCollectLabels)
  // plus the display name/color, then re-renders the timeline + list so the new
  // label shows everywhere immediately.
  function relabelSegment(segId, skillId) {
    const s = segments.find((x) => x.id === segId);
    if (!s || !SKILLS.some((k) => k.id === skillId)) return;
    const sk = skillById(skillId);
    s.skill_id = sk.id; s.name = sk.name; s.color = sk.color;
    renderTimeline();
    renderSegList();
    render();
    flashSave(`已标注分段 · ${sk.name}`);
  }

  // AUTO-LABEL (signal-based): propose trajectory segments from the episode's gripper
  // signal — gripper open -> closed -> open maps to approach / grasp / place. This is
  // a REAL automatic proposal (no model), which the annotator then REVIEWS + corrects
  // via the per-segment chips. The signal boundaries often differ from a human's
  // intent — surfacing that for review is the point.
  function segmentsFromGripper(sig, total) {
    if (!Array.isArray(sig) || !sig.length) return [];
    const mx = Math.max(...sig);
    if (!(mx > 0)) return [];
    const thr = 0.4 * mx;
    const closed = sig.map((v) => Number(v) > thr);
    const onset = closed.indexOf(true);
    if (onset < 0) return [];
    const release = closed.lastIndexOf(true) + 1;
    const N = total || sig.length;
    const grasp0 = clamp(onset, 0, N);
    const place0 = clamp(release, grasp0 + 1, N);
    const out = [];
    if (grasp0 > 0) out.push({ start: 0, end: grasp0, skill_id: 'approach' });
    if (place0 > grasp0) out.push({ start: grasp0, end: place0, skill_id: 'grasp' });
    if (N > place0) out.push({ start: place0, end: N, skill_id: 'place' });
    return out.filter((s) => s.end > s.start);
  }
  function autoLabelFromSignal() {
    const media = player.media;
    if (!media || !media.gripper) { toast('此片段无夹爪信号，暂不能自动标注', true); return; }
    fetch(media.gripper).then((r) => (r.ok ? r.json() : null)).then((sig) => {
      if (player.sel !== media.id) return; // episode switched while fetching
      const proposed = segmentsFromGripper(sig, TOTAL);
      if (!proposed.length) { toast('夹爪信号无明显抓取动作，无法自动标注', true); return; }
      segments = proposed.map((p) => {
        const sk = skillById(p.skill_id);
        return { id: `s${++segSeq}`, name: sk.name, color: sk.color, skill_id: p.skill_id, start: p.start, end: p.end };
      });
      player.markIn = null;
      recomputeBoundaries(); renderTimeline(); renderSegList(); renderActiveSkill(); render();
      toast(`已自动标注 ${segments.length} 段（基于夹爪信号）· 请复核并修正`);
    }).catch(() => toast('自动标注失败：无法读取信号', true));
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
  function curSeg(f) { return segments.find((s) => f >= s.start && f < s.end) || segments[segments.length - 1]; }

  // Active-skill readout — the labeler's current pen color/skill. Shown in the
  // segment-list header so number-key changes are visible without new heavy UI.
  function renderActiveSkill() {
    const head = $('#seglist-skill');
    if (!head) return;
    const sk = skillById(player.activeSkill);
    const mark = player.markIn != null ? ` · 入点 帧${player.markIn}` : '';
    head.innerHTML = `<span class="dot" style="background:${sk.color}"></span>当前技能 ${esc(sk.name)} (${esc(player.activeSkill)})${esc(mark)}`;
  }

  function render() {
    const f = player.cur, fi = Math.round(f);
    const rdFrame = $('#rd-frame'); if (rdFrame) rdFrame.textContent = String(fi).padStart(3, '0');
    const capFrame = $('#cap-frame'); if (capFrame) capFrame.textContent = String(fi).padStart(3, '0');
    const sec = f / FPS;
    const rdTc = $('#rd-tc');
    if (rdTc) rdTc.textContent = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${(sec % 60).toFixed(1).padStart(4, '0')}`;
    const p = (f / TOTAL) * 100;
    const playhead = $('#playhead'); if (playhead) playhead.style.left = p + '%';
    // FRAME-SEQUENCE media: show the extracted frame image at the playhead.
    if (player.frameMode && player.media) {
      const img = $('#real-frame-img');
      if (img) { const src = framePath(player.media, clamp(fi, 0, TOTAL - 1)); if (img.getAttribute('src') !== src) img.src = src; }
    }
    // Synthetic-only stage decoration: the procedural bbox/grip + event glow.
    // In media mode the real frame (video or image) is the stage, so we NEVER touch these.
    if (!player.media) {
      const [x, y, w, h] = bboxAt(f);
      const bbox = $('#bbox'), grip = $('#grip');
      if (bbox) bbox.style.cssText += `;left:${x}%;top:${y}%;width:${w}%;height:${h}%`;
      if (grip) grip.style.cssText += `;left:${x + w / 2 - 2}%;top:${y - 4}%`;
      const nearEv = events.some((e) => Math.abs(e.frame - fi) < 4);
      if (bbox) bbox.style.borderColor = nearEv ? 'var(--danger)' : 'var(--acc)';
    }
    const cur = curSeg(fi); const cs = cur ? cur.id : null;
    $$('#lane-seg .seg-block').forEach((b) => b.classList.toggle('sel', b.dataset.id === cs));
    $$('#seglist .seg-row').forEach((r) => r.classList.toggle('sel', r.dataset.id === cs));
  }

  /* ------------------------------- playback -------------------------------- */
  let timer = null, last = 0;
  function tick() {
    if (!player.playing) return;
    const now = performance.now();
    if (!last) last = now;
    const dt = Math.min((now - last) / 1000, 0.1); last = now;
    player.cur += FPS * player.speed * dt;
    if (player.cur >= TOTAL) { player.cur = TOTAL; setPlaying(false); render(); return; }
    render();
  }
  function setPlaying(on) {
    player.playing = on; last = 0;
    const canvas = $('#canvas'); if (canvas) canvas.classList.toggle('playing', on);
    const playicon = $('#playicon'); if (playicon) playicon.setAttribute('d', on ? 'M7 5h3v14H7zM14 5h3v14h-3z' : 'M8 5v14l11-7z');
    clearInterval(timer);
    // MEDIA MODE: the native <video> is the clock. Drive it directly and RETURN
    // before the synthetic timer block so the timer + video never double-drive
    // state.cur. The video's `timeupdate`/`ended` listeners (bound once in start)
    // push state.cur back into render().
    if (player.media && !player.frameMode) {
      const vid = $('#real-frame');
      if (vid) {
        if (on) { if (player.cur >= TOTAL) { try { vid.currentTime = 0; } catch (_) {} } vid.play().catch(() => {}); }
        else vid.pause();
      }
      return;
    }
    // Synthetic AND frame-sequence media both use the timer clock (render() updates
    // the synthetic bbox or the frame <img> respectively).
    if (on) { if (player.cur >= TOTAL) player.cur = 0; timer = setInterval(tick, 33); }
  }
  function seek(f) {
    player.cur = clamp(f, 0, TOTAL);
    // MEDIA MODE: move the real <video> playhead. timeupdate will re-render, but
    // render() now too so the readout/playhead update immediately on a paused seek.
    if (player.media && !player.frameMode) { const vid = $('#real-frame'); if (vid) { try { vid.currentTime = player.cur / FPS; } catch (_) {} } }
    render();
  }

  /* --------------------------- keyframe stepping --------------------------- */
  // boundaries is recomputed from the LIVE authored segments on every mutation
  // (commit / delete / episode switch) so ← / → keyframe stepping never reads a
  // stale snapshot. Always includes the timeline ends so stepping still works
  // with zero authored segments.
  let boundaries = [0, TOTAL];
  function recomputeBoundaries() {
    boundaries = [...new Set([0, TOTAL, ...segments.flatMap((s) => [s.start, s.end])])].sort((a, b) => a - b);
  }
  recomputeBoundaries();
  function step(dir) {
    const f = Math.round(player.cur);
    if (dir < 0) { const prev = [...boundaries].reverse().find((b) => b < f); seek(prev ?? 0); }
    else { const nxt = boundaries.find((b) => b > f); seek(nxt ?? TOTAL); }
  }

  /* ----------------------- keyboard-first segment authoring ---------------- */
  let segSeq = 0;
  // Number key -> active skill. Reflects in the seglist header readout.
  function setActiveSkill(skillId) {
    if (!SKILLS.some((s) => s.id === skillId)) return;
    player.activeSkill = skillId;
    renderActiveSkill();
    flashSave('技能 · ' + skillById(skillId).name);
  }
  // I: set mark-in at the current frame.
  function markInHere() {
    player.markIn = Math.round(player.cur);
    renderActiveSkill();
    toast('已设入点 @帧 ' + player.markIn);
  }
  // Commit a {start,end,skill_id} segment from markIn -> cur for the active
  // skill. Requires markIn set and start < end (else warn-toast, no commit).
  // Carries the vocab name/color/id so the existing renderers work unchanged;
  // clears markIn; recomputes boundaries; re-renders timeline + seg list.
  function commitSegment() {
    if (player.markIn == null) { toast('请先按 I 设入点', true); return; }
    const cur = Math.round(player.cur);
    const start = Math.min(player.markIn, cur);
    const end = Math.max(player.markIn, cur);
    if (start >= end) { toast('入点与出点不能相同，分段无效', true); return; }
    // Reject a segment that overlaps any existing one (duplicate/overlapping spans
    // would author conflicting trajectory labels). Half-open overlap test:
    // [start,end) intersects [s.start,s.end) iff start < s.end && end > s.start.
    if (segments.some((s) => start < s.end && end > s.start)) { toast('与已有分段重叠，请调整入/出点', true); return; }
    const sk = skillById(player.activeSkill);
    segments.push({ id: `s${++segSeq}`, name: sk.name, color: sk.color, skill_id: player.activeSkill, start, end });
    player.markIn = null;
    recomputeBoundaries();
    renderTimeline();
    renderSegList();
    renderActiveSkill();
    render();
    flashSave(`已添加分段 · ${sk.name} 帧${start}-${end}`);
  }
  // Backspace: delete the LAST authored segment (rapid-labeling recovery).
  function deleteLastSegment() {
    if (!segments.length) { toast('暂无可删除的分段', true); return; }
    const removed = segments.pop();
    recomputeBoundaries();
    renderTimeline();
    renderSegList();
    render();
    flashSave(`已删除分段 · ${removed.name}`);
  }

  /* ------------------------------ scrub on track --------------------------- */
  function bindTrack() {
    const track = $('#track'), tip = $('#scrubtip');
    if (!track) return;
    const ratio = (e) => clamp((e.clientX - track.getBoundingClientRect().left) / track.clientWidth, 0, 1);
    let dragging = false;
    const apply = (e) => seek(Math.round(ratio(e) * TOTAL));
    track.addEventListener('mousedown', (e) => { dragging = true; setPlaying(false); apply(e); });
    window.addEventListener('mousemove', (e) => {
      if (dragging) apply(e);
      const r = track.getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top - 30 && e.clientY <= r.bottom) {
        const f = Math.round(ratio(e) * TOTAL);
        if (tip) { tip.style.left = (f / TOTAL * 100) + '%'; tip.textContent = '帧 ' + f; }
      }
    });
    window.addEventListener('mouseup', () => { dragging = false; });
  }

  /* --------------------------------- tabs ---------------------------------- */
  function moveInk() {
    const on = $('.ins-tab.on'), ink = $('#ins-ink'), wrap = $('#ins-tabs');
    if (!on || !ink || !wrap) return;
    const r = on.getBoundingClientRect(), rw = wrap.getBoundingClientRect();
    ink.style.left = (r.left - rw.left) + 'px';
    ink.style.width = r.width + 'px';
  }
  function bindTabs() {
    $$('.ins-tab').forEach((t) => t.addEventListener('click', () => {
      $$('.ins-tab').forEach((x) => x.classList.toggle('on', x === t));
      player.tab = t.dataset.tab; moveInk();
      const lv = $('#labels-view'); if (lv) lv.style.display = player.tab === 'labels' ? '' : 'none';
      const tv = $('#task-view'); if (tv) tv.style.display = player.tab === 'task' ? '' : 'none';
      const av = $('#activity-view'); if (av) av.style.display = player.tab === 'activity' ? '' : 'none';
    }));
  }

  /* ------------------------- extra views (task/activity) ------------------- */
  function buildViews() {
    const body = $('#ins-body');
    if (!body || $('#labels-view')) return;
    const labels = document.createElement('div'); labels.id = 'labels-view';
    while (body.firstChild) labels.appendChild(body.firstChild);
    body.appendChild(labels);
    const task = document.createElement('div'); task.id = 'task-view'; task.style.display = 'none';
    task.innerHTML = `<div class="sec"><div class="sec-h">片段信息</div>
      <div class="seglist">
        ${[['数据集', 'warehouse-pick-v1'], ['机器人', 'mobile_manipulator'], ['采集单元', 'warehouse-a'], ['帧 / 帧率', '240 · 30fps'], ['负责人', 'operator-a'], ['创建', '2 小时前']]
        .map(([k, v]) => `<div class="seg-row" style="cursor:default;grid-template-columns:1fr auto"><div class="nm" style="font-weight:500;color:var(--ink-2)">${k}</div><div class="dur" style="color:var(--ink)">${v}</div></div>`).join('')}
      </div></div>`;
    body.appendChild(task);
    const act = document.createElement('div'); act.id = 'activity-view'; act.style.display = 'none';
    const feed = [['operator-a', '打开片段进行标注', '刚刚'], ['system', '自动追踪生成目标框', '3 分钟前'], ['ml-eng-b', '标记滑移恢复事件 @帧165', '12 分钟前'], ['operator-a', '创建轨迹分段 ×4', '18 分钟前'], ['system', '导入完成 · 240 帧', '2 小时前']];
    act.innerHTML = `<div class="sec"><div class="sec-h">活动轨迹</div>
      <div class="seglist">${feed.map(([w, t, a]) => `<div class="seg-row" style="cursor:default"><div class="bar" style="background:var(--acc)"></div>
        <div><div class="nm" style="font-weight:500">${w}</div><div class="rg" style="font-family:var(--font);color:var(--ink-2)">${t}</div></div>
        <div class="dur" style="color:var(--ink-4)">${a}</div></div>`).join('')}</div></div>`;
    body.appendChild(act);
  }

  /* save / toast live in embodied-platform.js (shared shell). The 通过 button
     keeps its static data-action="save-annotation" so syncWriteControls can RBAC-
     disable it, but its click is now bound directly here (stopPropagation suppresses
     the shell's bubble-phase delegated handler) — so passAndAdvance is the SINGLE
     save owner for both click and Enter. runAction returns true on a landed save and
     false when it swallowed an error; afterSave (advance + toast) is gated on that. */
  function passAndAdvance() {
    const passBtn = $('#b-pass');
    // Route through the same runAction every other write uses; keeps RBAC +
    // validation + live/offline branching identical. runAction RESOLVES even when it
    // swallows a FieldValidationError (the empty-segments guard / an offline media
    // dataset not in the demo data layer) — but resolves to FALSE in that case, so we
    // only advance + toast when the save actually LANDED (ok === true).
    if (passBtn && !passBtn.disabled && typeof runAction === 'function') {
      runAction('save-annotation').then((ok) => { if (ok) afterSave(); });
    } else {
      flashSave();
    }
  }
  // Shared post-save step for Enter and the 通过 click: only advance + toast when
  // the save actually LANDED. Two honesty gates: (1) at least one authored
  // segment exists (empty-segments save loud-no-ops in the data layer); (2) the
  // save left no inline field error. runAction catches a FieldValidationError and
  // RESOLVES, so without gate (2) an offline media save — whose dataset isn't in
  // the demo data layer — would advance having written nothing. The error sets
  // aria-invalid on the annotation field, which we detect here.
  function afterSave() {
    const labels = typeof window.annoCollectLabels === 'function' ? window.annoCollectLabels() : [];
    if (!labels.length) return;
    if (document.querySelector('#m-annotation [aria-invalid="true"]')) return;
    advanceQueue();
  }
  // Advance to the NEXT queue item after a save, or — at the end of the queue —
  // stay put but clear the authored segments so a second Enter loud-no-ops instead
  // of re-committing the same task. Never silently wraps to queue[0] (an already-
  // processed item); each branch owns its own "已通过" toast (moved out of
  // afterSave) so the message reflects what actually happened.
  function advanceQueue() {
    const queue = buildQueue();
    const idx = queue.findIndex((q) => q.id === player.sel);
    const next = queue[idx + 1];
    if (next && next.id !== player.sel) {
      toast('已通过 · 进入下一片段');
      selectEpisode(next.id);
    } else {
      segments = [];
      player.markIn = null;
      segSeq = 0;
      recomputeBoundaries();
      renderTimeline();
      renderSegList();
      renderActiveSkill();
      render();
      renderQueue();
      toast('已通过 · 队列已全部处理完');
    }
  }

  function setQueueCollapsed(collapsed) {
    const anno = $('#anno');
    if (!anno) return;
    anno.classList.toggle('q-collapsed', collapsed);

    const qcol = $('#qcol');
    if (qcol) {
      qcol.setAttribute('aria-expanded', String(!collapsed));
      qcol.setAttribute('aria-label', collapsed ? '展开队列' : '折叠队列');
      qcol.title = collapsed ? '展开队列' : '折叠队列';
    }

    const restore = $('#qrestore');
    if (restore) {
      restore.setAttribute('aria-expanded', String(!collapsed));
    }
  }

  /* ------------------------------- bindings -------------------------------- */
  function bind() {
    const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
    on('#b-play', 'click', () => setPlaying(!player.playing));
    on('#bigplay', 'click', () => setPlaying(true));
    on('#b-prev', 'click', () => step(-1));
    on('#b-next', 'click', () => step(1));
    $$('#speed button').forEach((b) => b.addEventListener('click', () => {
      player.speed = +b.dataset.x; $$('#speed button').forEach((x) => x.classList.toggle('on', x === b));
      // MEDIA MODE: the native <video> owns rate; the synthetic timer reads
      // player.speed each tick so no extra work is needed there.
      if (player.media && !player.frameMode) { const vid = $('#real-frame'); if (vid) vid.playbackRate = player.speed; }
    }));
    $$('.q-filter button').forEach((b) => b.addEventListener('click', () => {
      player.filter = b.dataset.filter; $$('.q-filter button').forEach((x) => x.classList.toggle('on', x === b)); renderQueue();
    }));
    $$('.vchip[data-layer]').forEach((b) => b.addEventListener('click', () => {
      b.classList.toggle('on');
      // MEDIA MODE: the synthetic bbox/grip/frameimg overlays stay hidden behind
      // the real <video>; the chip still toggles its .on state but we never
      // re-show a synthetic overlay over real footage.
      if (player.media) return;
      const layer = b.dataset.layer;
      if (layer === 'bbox') { const n = $('#bbox'); if (n) n.style.display = b.classList.contains('on') ? '' : 'none'; }
      if (layer === 'grip') { const n = $('#grip'); if (n) n.style.display = b.classList.contains('on') ? '' : 'none'; }
      if (layer === 'depth') { const n = $('#frameimg'); if (n) n.style.filter = b.classList.contains('on') ? 'hue-rotate(150deg) saturate(1.5) contrast(1.05)' : ''; }
    }));
    $$('#ttype button').forEach((b) => b.addEventListener('click', () => {
      $$('#ttype button').forEach((x) => x.classList.toggle('on', x === b)); flashSave();
    }));
    $$('#successtoggle button').forEach((b) => b.addEventListener('click', () => {
      $$('#successtoggle button').forEach((x) => x.classList.remove('on'));
      b.classList.add('on'); flashSave('结果已记录');
    }));
    on('#grounding', 'input', () => flashSave());
    // Mirror the O-key path: commit a segment from markIn -> cur (shared helper).
    on('#addseg', 'click', () => commitSegment());
    on('#autolabel', 'click', () => autoLabelFromSignal());
    // #b-pass: this target-phase listener calls stopPropagation to suppress the
    // shell's bubble-phase delegated [data-action] handler, making passAndAdvance the
    // SINGLE save owner. The button keeps data-action="save-annotation" only so
    // syncWriteControls can RBAC-disable it. Click and Enter now share passAndAdvance,
    // so both gate advance + toast on runAction's real result (ok === true).
    on('#b-pass', 'click', (e) => { e.stopPropagation(); passAndAdvance(); });
    on('#b-rework', 'click', () => toast('已退回返工', true));
    on('#qcol', 'click', () => { const a = $('#anno'); setQueueCollapsed(!a?.classList.contains('q-collapsed')); });
    on('#qrestore', 'click', () => setQueueCollapsed(false));
    setQueueCollapsed(Boolean($('#anno')?.classList.contains('q-collapsed')));
    // keyboard — only while the annotation module is active and not in an input
    window.addEventListener('keydown', (e) => {
      const mod = $('#m-annotation');
      if (!mod || !mod.classList.contains('on')) return;
      if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      if (e.code === 'Space') { e.preventDefault(); setPlaying(!player.playing); }
      else if (e.code === 'ArrowLeft') { e.preventDefault(); step(-1); }
      else if (e.code === 'ArrowRight') { e.preventDefault(); step(1); }
      else if (e.key === '1') setActiveSkill('approach');
      else if (e.key === '2') setActiveSkill('grasp');
      else if (e.key === '3') setActiveSkill('lift');
      else if (e.key === '4') setActiveSkill('place');
      else if (e.key === 'i' || e.key === 'I') markInHere();
      else if (e.key === 'o' || e.key === 'O') commitSegment();
      else if (e.key === 'Backspace') { e.preventDefault(); deleteLastSegment(); }
      else if (e.code === 'Enter') { e.preventDefault(); passAndAdvance(); }
    });
    window.addEventListener('resize', moveInk);
  }

  /* --------------------------------- init ---------------------------------- */
  // Bind the native <video> clock ONCE. Each listener no-ops in synthetic mode
  // (guarded by player.media) so they never fire while the timer drives — and we
  // never rebind per episode (which would leak/double-fire).
  function bindVideo() {
    const vid = $('#real-frame');
    if (!vid) return;
    vid.addEventListener('timeupdate', () => {
      if (!player.media || player.frameMode) return;
      player.cur = clamp(vid.currentTime * FPS, 0, TOTAL);
      render();
    });
    vid.addEventListener('ended', () => {
      if (!player.media || player.frameMode) return;
      setPlaying(false);
    });
  }

  // Load real-media episodes from the manifest and PREPEND them to the queue.
  // Additive + non-destructive: on success we re-render the queue (the synthetic
  // demo stays as the fallback below them); on any failure we leave the queue
  // exactly as-is. We do NOT auto-select a media item.
  function loadMediaManifest() {
    fetch('media/manifest.json').then((r) => (r.ok ? r.json() : null)).then((m) => {
      const eps = m && Array.isArray(m.episodes) ? m.episodes : [];
      mediaEpisodes = eps.map((e) => ({
        id: e.id,
        dataset: e.dataset,
        robot: e.robot,
        task: e.task,
        fps: Number(e.fps) || 30,
        frames: Number(e.frames) || 0,
        width: Number(e.width) || 0,
        height: Number(e.height) || 0,
        video: e.video,
        framesDir: e.framesDir || null,
        gold: e.gold || null,
        gripper: e.gripper || null,
        status: e.status || 'review',
      })).filter((e) => e.id && (e.video || e.framesDir));
      if (mediaEpisodes.length) renderQueue();
    }).catch(() => {});
  }

  function start() {
    if (!$('#m-annotation')) return;
    renderQueue(); renderTimeline(); renderSegList(); renderActiveSkill(); buildViews(); bind(); bindTabs(); bindTrack(); bindVideo();
    loadMediaManifest();
    // Apply the initially-shown episode's mode/TOTAL once (no toast, no segment
    // reset) so the first render's TOTAL matches its real frame count rather than
    // the synthetic 240 default.
    applyEpisodeMode(player.sel);
    seek(0);
    const ink = $('#ins-ink');
    if (ink) {
      ink.style.transition = 'none'; moveInk();
      requestAnimationFrame(() => requestAnimationFrame(() => { ink.style.transition = ''; }));
    }
    // Router hooks: annoOnShow re-aligns the ink when the tab becomes visible;
    // annoSync re-renders ONLY the live queue (never #ins-body, which holds the
    // save-annotation inputs) when fresh state.data lands after refreshState().
    window.annoOnShow = moveInk;
    window.annoSync = renderQueue;
    // Bridge: the preserved save-annotation action (embodied-platform.js) reads
    // the user-authored segments through this collector. Returns [] before any
    // segment is authored (the save then loud-no-ops). Same window.* convention
    // as annoSync/annoOnShow above.
    window.annoCollectLabels = () => segments.map((s) => ({ start_frame: s.start, end_frame: s.end, skill_id: s.skill_id || s.id }));
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}());
