/**
 * Ops role console — prototype over in-page MOCK data (same numbers the old
 * dashboard showed). Actions mutate the mock + append event-log lines only;
 * nothing is written to the backend.
 */
import { initCmdk, renderTree } from './console.js';

const MOCK = {
    projects: [
        { id: 'med-ct', label: '医疗 CT 肿瘤分割', batches: [
            { id: 'CT-2025-001', label: '三甲医院 · 86/142 层', due: '今日', risk: true,  pending: 56,  stage: '审核' },
            { id: 'CT-2025-002', label: '三甲医院 · 0/98 层',  due: '06-12', risk: false, pending: 98,  stage: '标注' },
        ]},
        { id: 'robot-grasp', label: '机器人抓取数据集 v3', batches: [
            { id: 'EP-0042', label: 'ep 0042 · 抓取方块', due: '今日', risk: false, pending: 1, stage: '审核' },
            { id: 'EP-0043', label: 'ep 0043 · 放置入箱', due: '06-11', risk: true,  pending: 1, stage: '标注' },
        ]},
    ],
    stages: ['采集', '标注', '审核', '验收', '交付'],
    stageCounts: { 采集: 312, 标注: 1248, 审核: 7, 验收: 41, 交付: 0 },
    riskStage: '审核',
    reviewers: [
        { name: '张慧', domain: '医疗影像', load: 0.92 },
        { name: '王怡', domain: '机器人',   load: 0.55 },
        { name: '刘欣', domain: '医疗影像', load: 0.78 },
    ],
    events: [
        { t: '12:04', kind: 'pass',   text: 'ep0041 通过质检（IoU 0.93）' },
        { t: '12:02', kind: 'risk',   text: 'CT-2025-001 一致性下降 3.2%' },
        { t: '11:58', kind: 'assign', text: '王怡 ← ep0043 已分配' },
    ],
};

const $ = (id) => document.getElementById(id);

function logEvent(kind, text) {
    const now = new Date();
    const t = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    MOCK.events.unshift({ t, kind, text });
    if (MOCK.events.length > 200) MOCK.events.length = 200;   // render slices 12; cap the backing array
    drawEvents();
}

function drawEvents() {
    const box = $('event-log');
    box.textContent = '';
    for (const ev of MOCK.events.slice(0, 12)) {
        const row = document.createElement('div');
        row.className = 'console-event';
        row.dataset.kind = ev.kind;
        const time = document.createElement('time');
        time.textContent = ev.t;
        const span = document.createElement('span');
        span.textContent = ev.text;
        row.append(time, span);
        box.appendChild(row);
    }
}

function drawPipeline() {
    const svg = $('pipeline-diagram');
    const W = svg.clientWidth || 760;
    if (MOCK.stages.length < 2) return;   // nothing to draw between 0 or 1 nodes
    const y = 46, r = 9, pad = 40;
    const step = (W - pad * 2) / (MOCK.stages.length - 1);
    let html = `<line x1="${pad}" y1="${y}" x2="${W - pad}" y2="${y}" stroke="var(--ds-line-strong)" stroke-width="4"/>`;
    MOCK.stages.forEach((s, i) => {
        const x = pad + i * step;
        const risk = s === MOCK.riskStage;
        const color = risk ? '#d98c5f' : '#7ec98f';
        html += `<circle cx="${x}" cy="${y}" r="${r}" fill="var(--ds-canvas)" stroke="${color}" stroke-width="4"/>`;
        html += `<text x="${x}" y="${y + 28}" text-anchor="middle" font-size="13" fill="${risk ? '#d98c5f' : 'var(--ds-ink-soft)'}" font-family="IBM Plex Sans SC">${s}${risk ? ' ⚠' : ''}</text>`;
        html += `<text x="${x}" y="${y - 18}" text-anchor="middle" font-size="13" fill="var(--ds-ink)" font-family="IBM Plex Mono">${MOCK.stageCounts[s]}</text>`;
    });
    svg.innerHTML = html;   // innerHTML on MOCK literals only — never user/API data
}

function inspect(batch, projectLabel) {
    const box = $('ops-inspector');
    box.textContent = '';
    const dl = document.createElement('dl');
    const kv = (k, v, cls) => {
        const row = document.createElement('div');
        row.className = 'console-kv';
        const dt = document.createElement('dt'); dt.textContent = k;
        const dd = document.createElement('dd'); dd.textContent = v;
        if (cls) dd.className = cls;
        row.append(dt, dd);
        dl.appendChild(row);
    };
    kv('批次', batch.id);
    kv('项目', projectLabel);
    kv('阶段', batch.stage);
    kv('待处理', String(batch.pending));
    kv('截止', batch.due);
    kv('风险', batch.risk ? '⚠ 一致性偏低' : '正常', batch.risk ? 'console-state-risk' : 'console-state-pass');
    const actions = document.createElement('div');
    actions.style.marginTop = '10px';
    for (const [label, kind, note] of [['分配审核员', 'assign', '已分配下一位空闲审核员'], ['提升优先级', 'risk', '已置顶处理队列']]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'console-action-btn';
        b.textContent = label;
        b.addEventListener('click', () => logEvent(kind, `${batch.id} ${note}`));
        actions.appendChild(b);
    }
    box.append(dl, actions);
}

function drawTree() {
    renderTree($('org-tree'), MOCK.projects.map((p) => ({
        id: p.id,
        label: p.label,
        meta: String(p.batches.length),
        children: p.batches.map((b) => ({
            id: b.id,
            label: b.id,
            meta: b.stage,
            annotated: !b.risk,
            current: false,
            onSelect: () => inspect(b, p.label),
        })),
    })));
}

function drawTables() {
    const batches = MOCK.projects.flatMap((p) => p.batches.map((b) => ({ ...b, project: p.label })));
    const bt = $('batch-table');
    bt.innerHTML = '<thead><tr><th>BATCH</th><th>PROJECT</th><th>STAGE</th><th>PENDING</th><th>DUE</th></tr></thead>';   // innerHTML on MOCK literals only — never user/API data
    const tbody = document.createElement('tbody');
    for (const b of batches) {
        const tr = document.createElement('tr');
        for (const v of [b.id, b.project, b.stage, String(b.pending), b.due]) {
            const td = document.createElement('td');
            td.textContent = v;
            tr.appendChild(td);
        }
        if (b.risk) tr.lastChild.className = 'console-state-risk';
        tr.addEventListener('click', () => inspect(b, b.project));
        tbody.appendChild(tr);
    }
    bt.appendChild(tbody);

    const rt = $('reviewer-table');
    rt.innerHTML = '<thead><tr><th>REVIEWER</th><th>DOMAIN</th><th>LOAD</th></tr></thead>';   // innerHTML on MOCK literals only — never user/API data
    const rb = document.createElement('tbody');
    for (const r of MOCK.reviewers) {
        const tr = document.createElement('tr');
        const meter = `<span class="console-meter"><span ${r.load > 0.85 ? 'class="risk"' : ''} style="width:${Math.round(r.load * 100)}%"></span></span> ${Math.round(r.load * 100)}%`;
        tr.innerHTML = `<td>${r.name}</td><td>${r.domain}</td><td>${meter}</td>`;   // innerHTML on MOCK literals only — never user/API data
        rb.appendChild(tr);
    }
    rt.appendChild(rb);
}

$('ops-date').textContent = new Date().toISOString().slice(0, 10);
$('ticker').textContent = ' 今日到期 3 批次 · 待审核 1,248 · 质量通过率 96.8%（目标 95%）';
drawTree(); drawEvents(); drawPipeline(); drawTables();
window.addEventListener('resize', drawPipeline);

initCmdk([
    { id: 'goto-label', match: (q) => !q || '标注 label'.includes(q), label: () => '前往标注台', hint: '', run: () => { window.location.href = 'embodied.html'; } },
    { id: 'goto-qc',    match: (q) => !q || '质检 qc'.includes(q),    label: () => '前往质检',   hint: '', run: () => { window.location.href = 'index.html#annotation'; } },
]);
