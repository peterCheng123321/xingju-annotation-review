/* =============================================================================
   Console shell — rail + router + Data module + shared toast/save
   ============================================================================= */
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/* ------------------------------- icons ----------------------------------- */
const ICON = {
  overview:'<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"></rect><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"></rect><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"></rect><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"></rect>',
  data:'<ellipse cx="12" cy="6" rx="7" ry="3"></ellipse><path d="M5 6v12c0 1.66 3.13 3 7 3s7-1.34 7-3V6"></path><path d="M5 12c0 1.66 3.13 3 7 3s7-1.34 7-3"></path>',
  annotation:'<path d="m15 4 5 5L9 20H4v-5L15 4Z"></path><path d="m13 6 5 5"></path>',
  training:'<circle cx="12" cy="12" r="3"></circle><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"></path>',
  models:'<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z"></path><path d="m4 7.5 8 4.5 8-4.5M12 12v9"></path>',
  simulation:'<circle cx="12" cy="12" r="9"></circle><path d="M3 12h18M12 3c2.5 2.6 2.5 15.4 0 18M12 3c-2.5 2.6-2.5 15.4 0 18"></path>',
  deployment:'<path d="M5.5 14.5 12 3l6.5 11.5"></path><path d="M5.5 14.5 4 21l8-3 8 3-1.5-6.5"></path><path d="m9.5 13.5 5 0"></path>',
  learning:'<path d="M20 7a8 8 0 1 0 1.5 8"></path><path d="M20 3v4h-4"></path>',
  monitoring:'<path d="M3 12h4l2.5-6 4 13 2.5-7H21"></path>',
  audit:'<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z"></path><path d="M14 3v5h5M9 13h6M9 17h6"></path>',
  system:'<circle cx="12" cy="12" r="3"></circle><path d="M19.4 13.5a7.6 7.6 0 0 0 0-3l1.6-1.2-1.8-3.1-1.9.7a7.5 7.5 0 0 0-2.6-1.5L13.9 2h-3.8l-.4 2.4a7.5 7.5 0 0 0-2.6 1.5l-1.9-.7-1.8 3.1 1.6 1.2a7.6 7.6 0 0 0 0 3L2.4 14.7l1.8 3.1 1.9-.7a7.5 7.5 0 0 0 2.6 1.5l.4 2.4h3.8l.4-2.4a7.5 7.5 0 0 0 2.6-1.5l1.9.7 1.8-3.1-1.6-1.2Z"></path>',
};
const svg = (p) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;

const NAV = [
  { id:'overview', name:'总览' }, 'div',
  { id:'data', name:'数据' }, { id:'annotation', name:'标注', badge:true }, 'div',
  { id:'training', name:'训练' }, { id:'models', name:'模型' }, { id:'simulation', name:'Sim2Real' }, 'div',
  { id:'deployment', name:'部署' }, { id:'learning', name:'学习' }, { id:'monitoring', name:'监控', badge:true }, 'div',
  { id:'audit', name:'审计' }, { id:'system', name:'系统' },
];
const META = {
  overview:['总览','运行总览看板'], data:['数据','多模态数据管理'],
  annotation:['标注','warehouse-pick-v1 / episode-000042'], training:['训练','模型训练与优化'],
  models:['模型','模型版本管理'], simulation:['Sim2Real','仿真与虚实转换'],
  deployment:['部署','边缘推理部署'], learning:['学习','在线微调与学习'],
  monitoring:['监控','可视化监控看板'], audit:['审计','日志与审计'], system:['系统','系统管理'],
};
const SCAFFOLD = {
  training:'策略微调任务：LoRA / QLoRA / 蒸馏，状态机与产物登记。',
  models:'模型仓库与当前发布版本，激活与回滚、引用完整性校验。',
  simulation:'场景验证任务：Isaac / MuJoCo / ManiSkill，虚实差距追踪。',
  deployment:'机器人目标发布队列，边缘硬件灰度与审批。',
  learning:'困难样本回流队列，按优先级回流在线微调。',
  monitoring:'实时指标、日志流与告警阈值；时间范围与下钻。',
  audit:'仅追加的操作记录与变更轨迹，按资源回溯。',
  system:'离线兜底、保留策略与治理设置；角色权限。',
};
const SCAFFCHIPS = {
  training:['任务表','状态机','产物登记','优化器选择'],
  models:['版本列表','激活/回滚','引用校验','血缘'],
  simulation:['场景任务','成功率','虚实差距','回放'],
  deployment:['发布队列','灰度','审批流','回滚'],
  learning:['回流队列','优先级','原因标注','批次'],
  monitoring:['指标墙','日志流','告警','时间范围'],
  audit:['事件流','按资源筛选','导出','保留'],
  system:['保留策略','离线模式','角色权限','集群'],
};

/* ------------------------------- sparkline ------------------------------- */
function spark(pts, w = 64, h = 22) {
  const max = Math.max(...pts), min = Math.min(...pts);
  const P = pts.map((v, i) => ({ x: (i / (pts.length - 1)) * (w - 3) + 1.5, y: h - 3 - ((v - min) / ((max - min) || 1)) * (h - 6) }));
  const line = P.map(p => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ');
  const area = 'M' + P[0].x.toFixed(1) + ',' + (h - .5) + ' ' + P.map(p => 'L' + p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ') + ' L' + P[P.length-1].x.toFixed(1) + ',' + (h - .5) + ' Z';
  const last = P[P.length - 1];
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><path d="${area}" fill="currentColor" opacity=".13"></path><polyline points="${line}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"></polyline><circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="1.8" fill="currentColor"></circle></svg>`;
}

/* --------------------------- toast / autosave (shared) ------------------- */
let saveT = null, toastT = null;
window.toast = function (text, warn) {
  const t = $('#toast'); $('#toast-text').textContent = text;
  t.classList.toggle('warn', !!warn); t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2200);
};
window.flashSave = function (msg) {
  const chip = $('#savechip'); chip.classList.remove('saved'); chip.classList.add('saving');
  $('#save-text').textContent = '保存中…';
  clearTimeout(saveT);
  saveT = setTimeout(() => { chip.classList.remove('saving'); chip.classList.add('saved'); $('#save-text').textContent = '已保存 · 刚刚'; if (msg) window.toast(msg); }, 650);
};

/* -------------------------------- router --------------------------------- */
function buildRail() {
  $('#rail').innerHTML = NAV.map(n => n === 'div'
    ? '<div class="grp-div"></div>'
    : `<button class="rail-item" data-go="${n.id}">${svg(ICON[n.id])}${n.badge ? '<span class="badge"></span>' : ''}<span class="tip">${n.name}</span></button>`
  ).join('');
}
function ensureModule(id) {
  let m = $('#m-' + id);
  if (m) return m;
  m = document.createElement('section');
  m.className = 'module'; m.id = 'm-' + id; m.dataset.screenLabel = META[id][0];
  m.innerHTML = `<div class="scaffold"><div class="in">
    <div class="ic">${svg(ICON[id])}</div><h3>${META[id][0]} · ${META[id][1]}</h3>
    <p>${SCAFFOLD[id] || ''}<br>沿用同一套设计系统与组件，达到与「数据 / 标注」一致的完成度。</p>
    <div class="chips">${(SCAFFCHIPS[id] || []).map(c => `<span>${c}</span>`).join('')}</div>
  </div></div>`;
  $('#content').appendChild(m);
  return m;
}
function go(id) {
  $$('.rail-item').forEach(b => b.classList.toggle('on', b.dataset.go === id));
  $$('.module').forEach(m => m.classList.remove('on'));
  ensureModule(id).classList.add('on');
  $('#t-h1').textContent = META[id][0];
  $('#t-crumb').innerHTML = id === 'annotation'
    ? 'warehouse-pick-v1 / <span class="mono">episode-000042</span>' : META[id][1];
  if (id === 'annotation' && window.annoOnShow) window.annoOnShow();
  history.replaceState(null, '', '#' + id);
}

/* ------------------------------ Data module ------------------------------ */
const dMetrics = [
  { l:'数据集', v:'24', d:'+3', dir:'up', pts:[3,5,4,6,7,6,8,9] },
  { l:'排队任务', v:'7', d:'+2', dir:'up', pts:[2,3,3,4,3,5,6,7] },
  { l:'运行任务', v:'2', d:'−1', dir:'down', pts:[4,3,4,3,2,3,2,2] },
  { l:'学习队列', v:'11', d:'+5', dir:'up', pts:[4,5,6,6,8,9,10,11] },
];
let dRows = [
  { name:'warehouse-pick-v1', mod:'视觉-语言-动作', robot:'mobile_manipulator', frames:128, st:['ok','就绪'], up:'2 小时前', upm:120 },
  { name:'shelf-restock-v2', mod:'多模态', robot:'humanoid', frames:64, st:['run','导入中'], up:'12 分钟前', upm:12 },
  { name:'bin-sort-night', mod:'视觉', robot:'arm-6dof', frames:256, st:['ok','就绪'], up:'1 天前', upm:1440 },
  { name:'pallet-wrap-v3', mod:'动作', robot:'amr', frames:32, st:['info','待复核'], up:'3 天前', upm:4320 },
  { name:'conveyor-merge-v1', mod:'视觉-语言-动作', robot:'mobile_manipulator', frames:192, st:['ok','就绪'], up:'5 小时前', upm:300 },
  { name:'tote-induction-v2', mod:'多模态', robot:'humanoid', frames:148, st:['run','导入中'], up:'1 小时前', upm:60 },
];
const selected = new Set();
let sortKey = null, sortDir = 1;

function renderMetrics() {
  $('#data-metrics').innerHTML = dMetrics.map(m =>
    `<div class="metric"><div class="ml">${m.l}</div>
      <div class="mrow"><div class="mv num">${m.v}</div>${spark(m.pts)}</div>
      <div class="delta ${m.dir === 'down' ? 'down' : ''}">${m.dir === 'down' ? '▼' : '▲'} ${m.d} <span style="font-weight:400;color:var(--ink-4)">较上周</span></div></div>`).join('');
}
function renderRows() {
  let rows = [...dRows];
  if (sortKey) rows.sort((a, b) => {
    const va = sortKey === 'updated' ? a.upm : a[sortKey], vb = sortKey === 'updated' ? b.upm : b[sortKey];
    return (va > vb ? 1 : va < vb ? -1 : 0) * sortDir;
  });
  $('#data-body').innerHTML = rows.map(r => `<tr data-name="${r.name}">
    <td><span class="ck ${selected.has(r.name) ? 'on' : ''}" data-ck="${r.name}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 13 4 4L19 7"></path></svg></span></td>
    <td style="font-weight:550">${r.name}</td>
    <td class="dim">${r.mod}</td><td class="dim">${r.robot}</td>
    <td class="num">${r.frames}</td>
    <td><span class="tag ${r.st[0]}"><span class="d"></span>${r.st[1]}</span></td>
    <td class="dim">${r.up}</td>
    <td><span class="rowact" title="更多">⋯</span></td></tr>`).join('');
  $$('#data-body .ck').forEach(c => c.addEventListener('click', e => {
    e.stopPropagation(); const n = c.dataset.ck;
    selected.has(n) ? selected.delete(n) : selected.add(n); syncSel();
  }));
  $$('#data-body .rowact').forEach(a => a.addEventListener('click', e => { e.stopPropagation(); window.toast('行操作：查看 / 导入 / 删除'); }));
}
function syncSel() {
  $$('#data-body .ck').forEach(c => c.classList.toggle('on', selected.has(c.dataset.ck)));
  $('#ck-all').classList.toggle('on', selected.size === dRows.length && dRows.length > 0);
  const bar = $('#bulkbar');
  if (selected.size) { bar.style.display = ''; $('#bulkn').textContent = selected.size; }
  else bar.style.display = 'none';
}
function bindData() {
  renderMetrics(); renderRows();
  $('#ck-all').addEventListener('click', () => {
    if (selected.size === dRows.length) selected.clear(); else dRows.forEach(r => selected.add(r.name));
    renderRows(); syncSel();
  });
  $$('#data-table thead th[data-sort]').forEach(th => th.addEventListener('click', () => {
    const k = th.dataset.sort; if (sortKey === k) sortDir *= -1; else { sortKey = k; sortDir = 1; }
    $$('#data-table thead th').forEach(x => x.classList.remove('sorted'));
    th.classList.add('sorted'); renderRows(); syncSel();
  }));
  // modal
  const bd = $('#backdrop'), open = () => bd.classList.add('show'), close = () => bd.classList.remove('show');
  $('#open-create').addEventListener('click', open);
  $('#modal-x').addEventListener('click', close);
  $('#modal-cancel').addEventListener('click', close);
  $('#modal-create').addEventListener('click', () => { close(); window.flashSave('数据集已创建'); });
  bd.addEventListener('click', e => { if (e.target === bd) close(); });
  $$('.toolbar .chip').forEach(c => c.addEventListener('click', () => c.classList.toggle('on')));
}

/* ------------------------------- overview -------------------------------- */
function bindOverview() {
  $('#ov-spark').innerHTML = spark([62,65,63,70,72,78,81,84], 150, 46);
  $$('[data-go]').forEach(a => { if (a.classList.contains('rail-item')) return;
    a.addEventListener('click', () => go(a.dataset.go)); });
}

/* --------------------------------- init ---------------------------------- */
function init() {
  buildRail();
  $('#rail').addEventListener('click', e => { const b = e.target.closest('.rail-item'); if (b) go(b.dataset.go); });
  bindData(); bindOverview();
  $('#globalsearch').addEventListener('focus', () => window.toast('命令面板 ⌘K（演示）'));
  const start = (location.hash || '#data').slice(1);
  go(META[start] ? start : 'data');
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
