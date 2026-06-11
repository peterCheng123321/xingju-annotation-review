/* =============================================================================
   具身平台运营台 — Console
   Emerald "Direction A" shell + router + config-driven module renderer, layered
   ON TOP OF the preserved data/logic layer (API map, RBAC, login/session,
   demo-state, runAction). The data layer below is kept verbatim; the UI tail at
   the bottom re-skins and re-routes it. All dynamic text stays escaped.
   ============================================================================= */

/* ===========================================================================
   §0  DATA LAYER  (preserved verbatim — treat as a fixed library the UI calls)
   =========================================================================== */
const API = {
  datasets: '/api/embodied-platform/datasets',
  episodes: '/api/embodied-platform/episodes',
  imports: '/api/embodied-platform/imports',
  annotation: '/api/embodied-platform/annotation-tasks',
  training: '/api/embodied-platform/training-jobs',
  models: '/api/embodied-platform/models',
  simulation: '/api/embodied-platform/simulation-jobs',
  deployment: '/api/embodied-platform/deployments',
  learning: '/api/embodied-platform/learning-queue',
  monitoring: '/api/embodied-platform/monitoring/overview',
  audit: '/api/embodied-platform/audit-events',
  system: '/api/embodied-platform/system/settings',
  session: '/api/embodied-platform/session',
};

// QC / trained-ready are per-dataset sub-resources of the real ingest backend.
const datasetQcUrl = (datasetId) => `${API.datasets}/${encodeURIComponent(datasetId)}/qc`;
const datasetTrainedReadyUrl = (datasetId) => `${API.datasets}/${encodeURIComponent(datasetId)}/trained-ready`;

const state = {
  data: null,
  live: false,
  ready: false,
  degraded: false,
  liveFailures: [],
  demoSavedAt: null,
};

const API_READ_TIMEOUT_MS = 8000;
const API_WRITE_TIMEOUT_MS = 15000;
const DEMO_STATE_VERSION = 3;
const DEMO_STATE_KEY = `embodied-platform.demo-state.v${DEMO_STATE_VERSION}`;
const DEMO_STATE_PREFIX = 'embodied-platform.demo-state.';
const DEMO_STATE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const COLLECTIONS = [
  'datasets',
  'episodes',
  'imports',
  'annotation_tasks',
  'training_jobs',
  'models',
  'simulation_jobs',
  'deployments',
  'learning_queue',
  'audit_events',
];

const LIVE_ENDPOINTS = [
  { target: 'datasets', label: '数据集', url: API.datasets, fallback: [] },
  { target: 'episodes', label: '片段', url: API.episodes, fallback: [] },
  { target: 'imports', label: '导入任务', url: API.imports, fallback: [] },
  { target: 'annotation_tasks', label: '标注任务', url: API.annotation, fallback: [] },
  { target: 'training_jobs', label: '训练任务', url: API.training, fallback: [] },
  { target: 'models', label: '模型', url: API.models, fallback: [] },
  { target: 'simulation_jobs', label: '仿真任务', url: API.simulation, fallback: [] },
  { target: 'deployments', label: '部署任务', url: API.deployment, fallback: [] },
  { target: 'learning_queue', label: '学习队列', url: API.learning, fallback: [] },
  { target: 'monitoring', label: '监控', url: API.monitoring, fallback: {} },
  { target: 'audit_events', label: '审计', url: API.audit, fallback: [] },
  { target: 'system_settings', label: '系统设置', url: API.system, fallback: null },
];

const NON_WRITE_ACTIONS = new Set(['refresh-monitoring', 'reset-demo']);
const WRITE_ROLES = ['admin', 'data_manager', 'annotator', 'reviewer', 'ml_engineer', 'deployment_operator', 'operator'];
const ACTION_ROLES = {
  'create-dataset': ['admin', 'data_manager', 'operator'],
  'create-episode': ['admin', 'data_manager', 'operator'],
  'start-import': ['admin', 'data_manager', 'operator'],
  'save-annotation': ['admin', 'annotator', 'reviewer', 'operator'],
  'start-training': ['admin', 'ml_engineer', 'operator'],
  'activate-model': ['admin', 'ml_engineer', 'operator'],
  'start-simulation': ['admin', 'ml_engineer', 'operator'],
  'create-deployment': ['admin', 'deployment_operator', 'operator'],
  'enqueue-learning': ['admin', 'annotator', 'reviewer', 'operator'],
  'write-audit': WRITE_ROLES,
  'save-settings': ['admin'],
};

const LABELS = {
  queued: '排队中',
  running: '运行中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
  review: '待复核',
  open: '待处理',
  accepted: '已通过',
  rework: '返工',
  active: '已激活',
  current: '当前',
  set: '已设置',
  high: '高',
  normal: '普通',
  urgent: '紧急',
  low: '低',
  api: 'API',
  fixture: '演示数据',
  vision_language_action: '视觉-语言-动作',
  multimodal: '多模态',
  vision: '视觉',
  action: '动作',
  trajectory_segment: '轨迹分段',
  success_check: '成功检查',
  language_grounding: '语言对齐',
  safety_event: '安全事件',
  lora: 'LoRA',
  qlora: 'QLoRA',
  distillation: '蒸馏',
  full: '全量训练',
  dataset_count: '数据集数',
  episode_count: '片段数',
  queued_jobs: '排队任务',
  running_jobs: '运行任务',
  active_model_id: '当前模型',
  active_deployments: '活跃部署',
  open_learning_items: '待学习样本',
  recent_audit_events: '近期审计事件',
  sim_success_rate: '仿真成功率',
  retention_days: '保留天数',
  offline_mode: '离线模式',
  active_robot_fleet: '机器人集群',
  approval_required_for_edge: '边缘审批',
};

class FieldValidationError extends Error {
  constructor(fieldId, message) {
    super(message);
    this.name = 'FieldValidationError';
    this.fieldId = fieldId;
  }
}

function value(id) {
  const el = document.getElementById(id);
  // Fail loud on a wiring gap: a missing field must surface as a clear
  // FieldValidationError (caught by runAction → inline error + status), not a
  // TypeError on `null.value` that strands the whole action with no feedback.
  if (!el) throw new FieldValidationError(id, `表单字段缺失：${id}`);
  return el.value;
}

function textInput(id, label, max = 120) {
  const text = value(id).trim();
  if (!text) throw new FieldValidationError(id, `${label}不能为空`);
  if (text.length > max) throw new FieldValidationError(id, `${label}不能超过 ${max} 个字符`);
  return text;
}

function numberInput(id, label, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const raw = value(id).trim();
  const numberValue = Number(raw);
  if (
    !raw
    || !Number.isFinite(numberValue)
    || !Number.isInteger(numberValue)
    || numberValue < min
    || numberValue > max
  ) {
    throw new FieldValidationError(id, `${label}必须是 ${min} 到 ${max} 之间的整数`);
  }
  return numberValue;
}

function escapeHtml(valueToEscape) {
  return String(valueToEscape ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

async function fetchWithTimeout(url, options = {}, timeoutMs = API_READ_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error.name === 'AbortError') throw new Error(`${url} 请求超时`);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function apiGet(url) {
  const response = await fetchWithTimeout(url);
  if (!response.ok) throw new Error(`${url} ${response.status}`);
  return response.json();
}

async function apiWrite(url, body, method = 'POST') {
  const response = await fetchWithTimeout(
    url,
    {
      method,
      headers: writeHeaders(),
      body: JSON.stringify(body),
    },
    API_WRITE_TIMEOUT_MS,
  );
  if (!response.ok) {
    let detail = `${url} ${response.status}`;
    try {
      const payload = await response.json();
      if (payload.detail) detail = Array.isArray(payload.detail) ? JSON.stringify(payload.detail) : payload.detail;
    } catch {
      detail = `${url} ${response.status}`;
    }
    throw new Error(detail);
  }
  return response.json();
}

function currentPrincipal() {
  return {
    actor: sessionStorage.getItem('embodied.actor') || 'static-pwa',
    role: sessionStorage.getItem('embodied.role') || 'offline_demo',
    signature: sessionStorage.getItem('embodied.signature') || '',
  };
}

function writeHeaders() {
  const principal = currentPrincipal();
  return {
    'Content-Type': 'application/json',
    'X-Embodied-Role': principal.role,
    'X-Embodied-Actor': principal.actor,
    'X-Embodied-Signature': principal.signature,
  };
}

function roleAllowedForAction(action) {
  if (!action || NON_WRITE_ACTIONS.has(action)) return true;
  const allowedRoles = ACTION_ROLES[action];
  if (!allowedRoles) return false;
  return allowedRoles.includes(currentPrincipal().role);
}

function canUseLiveWrites(action = null) {
  const principal = currentPrincipal();
  return state.ready && state.live && !state.degraded && Boolean(principal.signature) && roleAllowedForAction(action);
}

function writeBlockReason(action = null) {
  if (!state.ready) return '平台数据仍在加载，写入已暂时锁定';
  if (!state.live) return '';
  if (state.degraded) return `API 部分可用：${state.liveFailures.join('、')} 不可用，写入已暂停`;
  if (!currentPrincipal().signature) return 'API 已连接（只读）：需要签名写入权限';
  if (!roleAllowedForAction(action)) return `当前角色 ${currentPrincipal().role} 无权执行该操作`;
  return '';
}

function syncWriteControls() {
  document.querySelectorAll('[data-action]').forEach((button) => {
    const action = button.dataset.action;
    button.disabled = !state.ready || Boolean(writeBlockReason(action));
    if (NON_WRITE_ACTIONS.has(button.dataset.action)) {
      button.disabled = !state.ready && button.dataset.action !== 'refresh-monitoring';
    }
    button.title = button.disabled ? (writeBlockReason(action) || '平台数据仍在加载') : '';
    button.setAttribute('aria-disabled', String(button.disabled));
  });

  const formLocked = !state.ready || (state.live && (!currentPrincipal().signature || state.degraded));
  // Scope to module-panel form controls only: the login form must stay usable
  // precisely when writes are locked (live + unsigned) so the operator can sign in.
  document.querySelectorAll('.module input, .module select').forEach((control) => {
    control.disabled = formLocked;
    control.title = formLocked ? (writeBlockReason() || '平台数据仍在加载') : '';
  });
}

// Fix item 6: detect a still-valid offline demo envelope in localStorage.
// loadLiveState() builds state.data purely from the live endpoints and never
// reads DEMO_STATE_KEY, so any work done while offline survives untouched in
// localStorage but would otherwise be INVISIBLE once the backend is reachable
// again — silently stranded, never surfaced. We never clear it on a live load
// (that is the do-not-lose-data guarantee); instead we surface a warning so the
// operator knows the unsynced local work is preserved and can reset to clear it.
function hasUnsyncedLocalWork() {
  try {
    const saved = localStorage.getItem(DEMO_STATE_KEY);
    if (!saved) return false;
    return isValidStoredDemoState(JSON.parse(saved));
  } catch {
    return false;
  }
}

function updateModeBanner() {
  const banner = document.getElementById('mode-banner');
  if (!banner) return;
  let text = '';
  let mode = '';
  if (!state.ready) {
    text = '正在加载平台数据，写入操作已锁定。';
    mode = 'loading';
  } else if (state.live && state.degraded) {
    text = `API 部分可用：${state.liveFailures.join('、')} 暂不可用；当前为只读模式，避免写入到不完整状态。`;
    mode = 'warning';
  } else if (state.live && !currentPrincipal().signature) {
    text = 'API 已连接（只读）：需要签名写入权限后才能保存变更。';
    mode = 'warning';
  } else if (!state.live) {
    const savedAge = state.demoSavedAt ? `，本地保存于 ${formatSavedAge(state.demoSavedAt)}` : '';
    text = `离线演示数据${savedAge}；写入只保存在当前浏览器。`;
    mode = 'offline';
  }

  // Item 6: when live, ADD (do not replace) a notice if unsynced offline work is
  // still in this browser. Appended across every live sub-branch so the warning
  // also surfaces in the at-risk fresh-session path (signed out, backend up) —
  // not only the signed+healthy case — where it would otherwise be masked by the
  // read-only banner. The envelope is kept (never discarded); 重置演示数据 clears it.
  if (state.live && hasUnsyncedLocalWork()) {
    const notice = '本浏览器仍存有未同步的离线演示数据（未在实时视图中显示，也未被覆盖）。如不再需要，可点击“重置演示数据”清除。';
    text = text ? `${text} ${notice}` : `API 已连接：${notice}`;
    mode = 'warning';
  }

  banner.textContent = text;
  banner.hidden = !text;
  banner.className = `mode-banner ${mode}`.trim();
}

function setStatus(live, detail = '') {
  const node = document.getElementById('api-status');
  state.live = live;
  node.textContent = detail || (live ? 'API 已连接' : '离线演示');
  node.className = `status-pill ${live ? 'live' : 'offline'}`;
  syncWriteControls();
  updateModeBanner();
}

function isSignedIn() {
  return Boolean(sessionStorage.getItem('embodied.signature'));
}

function renderPrincipal() {
  const toggle = document.getElementById('login-toggle');
  const form = document.getElementById('login-form');
  const label = document.getElementById('principal-label');
  const logout = document.getElementById('logout-btn');
  if (!toggle || !form || !label || !logout) return;
  const signedIn = isSignedIn();
  if (signedIn) {
    const principal = currentPrincipal();
    label.textContent = `${principal.actor} · ${principal.role}`;
    label.hidden = false;
    logout.hidden = false;
    toggle.hidden = true;
    form.hidden = true;
  } else {
    label.textContent = '';
    label.hidden = true;
    logout.hidden = true;
    toggle.hidden = false;
  }
}

async function submitLogin() {
  const actor = document.getElementById('login-actor').value.trim();
  const role = document.getElementById('login-role').value;
  const passcode = document.getElementById('login-passcode').value;
  if (!actor) {
    setStatus(state.live, '登录失败：操作者不能为空');
    return;
  }
  if (actor.length > 120) {
    setStatus(state.live, '登录失败：操作者不能超过 120 个字符');
    return;
  }
  let payload;
  try {
    const response = await fetchWithTimeout(
      API.session,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actor, role, passcode }),
      },
      API_WRITE_TIMEOUT_MS,
    );
    if (!response.ok) {
      let detail = `${response.status}`;
      try {
        const body = await response.json();
        if (body.detail) detail = Array.isArray(body.detail) ? JSON.stringify(body.detail) : body.detail;
      } catch {
        detail = `${response.status}`;
      }
      setStatus(state.live, `登录失败：${detail}`);
      return;
    }
    payload = await response.json();
  } catch (error) {
    setStatus(state.live, `登录失败：${error.message}`);
    return;
  }

  if (!payload || !payload.signature) {
    setStatus(state.live, '登录失败：响应缺少签名');
    return;
  }
  sessionStorage.setItem('embodied.actor', payload.actor || actor);
  sessionStorage.setItem('embodied.role', payload.role || role);
  sessionStorage.setItem('embodied.signature', payload.signature);
  document.getElementById('login-passcode').value = '';
  document.getElementById('login-form').hidden = true;
  renderPrincipal();
  syncWriteControls();
  updateModeBanner();
  await refreshState();
}

function logout() {
  sessionStorage.removeItem('embodied.actor');
  sessionStorage.removeItem('embodied.role');
  sessionStorage.removeItem('embodied.signature');
  renderPrincipal();
  syncWriteControls();
  updateModeBanner();
}

function setupLogin() {
  const toggle = document.getElementById('login-toggle');
  const form = document.getElementById('login-form');
  const submit = document.getElementById('login-submit');
  const logoutBtn = document.getElementById('logout-btn');
  if (!toggle || !form || !submit || !logoutBtn) return;
  toggle.addEventListener('click', () => {
    form.hidden = !form.hidden;
    if (!form.hidden) document.getElementById('login-actor').focus();
  });
  submit.addEventListener('click', () => { submitLogin(); });
  form.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submitLogin();
    }
  });
  logoutBtn.addEventListener('click', logout);
  renderPrincipal();
}

function emptyClientState() {
  return normaliseState({});
}

function normaliseState(data) {
  COLLECTIONS.forEach((collection) => {
    if (!Array.isArray(data[collection])) data[collection] = [];
    // Drop non-object members (e.g. a poisoned `datasets:[null]` from localStorage):
    // renderers read `r.id` on each row and would otherwise crash outside any try/catch.
    else data[collection] = data[collection].filter((item) => item && typeof item === 'object');
  });
  data.system_settings ||= {
    retention_days: 30,
    offline_mode: true,
    active_robot_fleet: 'warehouse-fleet-a',
    approval_required_for_edge: true,
  };
  data.monitoring ||= {};
  return data;
}

function isValidStoredDemoState(payload) {
  if (!payload || payload.version !== DEMO_STATE_VERSION || !payload.data || !payload.saved_at) return false;
  const savedAt = Date.parse(payload.saved_at);
  if (!Number.isFinite(savedAt) || Date.now() - savedAt > DEMO_STATE_TTL_MS) return false;
  return COLLECTIONS.every((collection) => Array.isArray(payload.data[collection]));
}

function cleanupOldDemoStateKeys() {
  try {
    Object.keys(localStorage)
      .filter((key) => key.startsWith(DEMO_STATE_PREFIX) && key !== DEMO_STATE_KEY)
      .forEach((key) => localStorage.removeItem(key));
  } catch {
    // localStorage can be disabled by the host shell; demo mode still works without persistence.
  }
}

function formatSavedAge(savedAt) {
  const elapsedMs = Math.max(0, Date.now() - Date.parse(savedAt));
  const minutes = Math.floor(elapsedMs / 60000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  return `${Math.floor(hours / 24)} 天前`;
}

async function loadDemoState(preferSaved = true) {
  cleanupOldDemoStateKeys();
  state.ready = false;
  state.degraded = false;
  state.liveFailures = [];
  state.demoSavedAt = null;

  if (preferSaved) {
    try {
      const saved = localStorage.getItem(DEMO_STATE_KEY);
      if (saved) {
        const payload = JSON.parse(saved);
        if (isValidStoredDemoState(payload)) {
          state.data = normaliseState(payload.data);
          state.demoSavedAt = payload.saved_at;
          state.ready = true;
          setStatus(false);
          renderAll();
          return;
        }
        localStorage.removeItem(DEMO_STATE_KEY);
      }
    } catch {
      localStorage.removeItem(DEMO_STATE_KEY);
    }
  }

  const response = await fetch('fixtures/demo-state.json');
  state.data = normaliseState(await response.json());
  state.ready = true;
  setStatus(false);
  renderAll();
}

async function loadLiveState() {
  state.ready = false;
  const results = await Promise.allSettled(LIVE_ENDPOINTS.map((endpoint) => apiGet(endpoint.url)));
  const successCount = results.filter((result) => result.status === 'fulfilled').length;
  if (successCount === 0) throw new Error('API 不可用，已切换到离线演示数据');

  const liveData = emptyClientState();
  const failures = [];
  results.forEach((result, index) => {
    const endpoint = LIVE_ENDPOINTS[index];
    if (result.status === 'fulfilled') {
      liveData[endpoint.target] = result.value;
    } else {
      failures.push(endpoint.label);
      liveData[endpoint.target] = endpoint.fallback ?? liveData[endpoint.target];
    }
  });

  state.data = normaliseState(liveData);
  state.ready = true;
  state.degraded = failures.length > 0;
  state.liveFailures = failures;
  state.demoSavedAt = null;
  setStatus(true, failures.length ? 'API 部分可用（只读）' : (currentPrincipal().signature ? 'API 已连接' : 'API 已连接（只读）'));
  renderAll();
}

function persistDemoState() {
  if (!state.live && state.data) {
    const savedAt = new Date().toISOString();
    const envelope = {
      version: DEMO_STATE_VERSION,
      saved_at: savedAt,
      data: state.data,
    };
    localStorage.setItem(DEMO_STATE_KEY, JSON.stringify(envelope));
    state.demoSavedAt = savedAt;
    updateModeBanner();
  }
}

async function refreshState(options = {}) {
  state.ready = false;
  syncWriteControls();
  updateModeBanner();
  try {
    await loadLiveState();
  } catch (error) {
    if (options.preserveLiveOnFailure && state.data) {
      state.ready = true;
      state.live = true;
      state.degraded = true;
      state.liveFailures = ['刷新'];
      state.demoSavedAt = null;
      setStatus(true, `写入已提交，刷新失败（只读）：${error.message}`);
      renderAll();
      return;
    }
    await loadDemoState();
  }
}

async function resetDemoState() {
  localStorage.removeItem(DEMO_STATE_KEY);
  cleanupOldDemoStateKeys();
  clearFieldErrors();
  if (state.live) {
    await refreshState();
  } else {
    await loadDemoState(false);
  }
}

function clearFieldError(id) {
  const input = document.getElementById(id);
  if (!input) return;
  input.removeAttribute('aria-invalid');
  input.removeAttribute('aria-describedby');
  const error = document.getElementById(`${id}-error`);
  if (error) error.remove();
}

function clearFieldErrors() {
  document.querySelectorAll('[aria-invalid="true"]').forEach((node) => clearFieldError(node.id));
}

function setFieldError(fieldId, message) {
  const input = document.getElementById(fieldId);
  if (!input) return;
  let error = document.getElementById(`${fieldId}-error`);
  if (!error) {
    error = document.createElement('span');
    error.id = `${fieldId}-error`;
    error.className = 'field-error';
    input.insertAdjacentElement('afterend', error);
  }
  error.textContent = message;
  input.setAttribute('aria-invalid', 'true');
  input.setAttribute('aria-describedby', error.id);
  input.focus();
}

function table(id, columns, rows) {
  const node = document.getElementById(id);
  if (!node) return;
  node.setAttribute('role', 'table');
  node.setAttribute('aria-label', node.dataset.label || id);
  const columnTemplate = `grid-template-columns: repeat(${Math.max(columns.length, 1)}, minmax(0, 1fr));`;
  if (!rows.length) {
    node.innerHTML = `<div class="row empty" role="row" style="${columnTemplate}"><span role="cell" data-label="状态">暂无记录</span></div>`;
    return;
  }
  const head = `<div class="row header" role="row" style="${columnTemplate}">${columns.map((col) => `<span role="columnheader">${escapeHtml(col)}</span>`).join('')}</div>`;
  const body = rows.map((row) => {
    const cells = columns.map((col, index) => {
      const cell = row[index] ?? '';
      const content = cell?.trustedHtml ? cell.value : escapeHtml(cell);
      return `<span role="cell" data-label="${escapeHtml(col)}"><span class="cell-label">${escapeHtml(col)}</span><span class="cell-value">${content}</span></span>`;
    }).join('');
    return `<div class="row" role="row" style="${columnTemplate}">${cells}</div>`;
  }).join('');
  node.innerHTML = head + body;
}

const STATUS_TOKENS = {
  queued: 'neutral',
  open: 'neutral',
  set: 'neutral',
  current: 'neutral',
  normal: 'neutral',
  running: 'info',
  succeeded: 'ok',
  accepted: 'ok',
  active: 'ok',
  review: 'warn',
  rework: 'warn',
  high: 'warn',
  failed: 'danger',
  cancelled: 'danger',
  urgent: 'danger',
  low: 'faint',
};

function statusToken(rawStatus) {
  return STATUS_TOKENS[rawStatus] || 'neutral';
}

function tag(text) {
  const token = statusToken(text);
  return {
    trustedHtml: true,
    value: `<span class="tag tag--${token}">${escapeHtml(LABELS[text] || text || '排队中')}</span>`,
  };
}

function appendLocalAudit(action, resource, detail = '') {
  const principal = currentPrincipal();
  state.data.audit_events.push({
    id: `audit-${Date.now()}`,
    action,
    resource,
    detail,
    actor: principal.actor,
    role: principal.role,
    created_at: new Date().toISOString(),
  });
}

// OFFLINE dashboard recompute (Fix item 3): mirror the backend MonitoringOverview
// (routes.py monitoring_overview, ~822-844) from the LIVE in-memory collections so
// the offline dashboards reflect real offline writes instead of the frozen fixture.
// Returns EXACTLY the backend's 9-key shape (no extra keys — otherwise they would
// leak into renderMonitoring's unknownEntries table fallback). NOTE (Rule 7/12):
// active_deployments + open_learning_items mirror the ACTUAL backend source, which
// counts {queued, running} — the task prose paraphrased active_deployments as
// 'succeeded/running'; we follow the code so offline numbers match live on reconnect.
function deriveMonitoring(d) {
  const jobs = [
    ...(d.imports || []),
    ...(d.training_jobs || []),
    ...(d.simulation_jobs || []),
    ...(d.deployments || []),
    ...(d.learning_queue || []),
  ];
  const simJobs = d.simulation_jobs || [];
  const simSucceeded = simJobs.filter((job) => job.status === 'succeeded').length;
  const activeModel = (d.models || []).find((model) => model.active);
  // No sim jobs offline -> keep the fixture's sim_success_rate (deliberate offline
  // refinement) rather than forcing 0; the backend always carries the collection.
  const simRate = simJobs.length
    ? simSucceeded / simJobs.length
    : Number(d.monitoring?.sim_success_rate ?? 0);
  return {
    dataset_count: (d.datasets || []).length,
    episode_count: (d.episodes || []).length,
    queued_jobs: jobs.filter((job) => job.status === 'queued').length,
    running_jobs: jobs.filter((job) => job.status === 'running').length,
    active_model_id: activeModel ? activeModel.id : null,
    active_deployments: (d.deployments || []).filter((dep) => ['queued', 'running'].includes(dep.status)).length,
    open_learning_items: (d.learning_queue || []).filter((item) => ['queued', 'running'].includes(item.status)).length,
    recent_audit_events: (d.audit_events || []).slice(-20).length,
    sim_success_rate: simRate,
  };
}

// Single seam: LIVE reads the API-built monitoring; OFFLINE recomputes from the
// live collections so dashboards stay truthful after an offline write.
function monitoringView(d) {
  return state.live ? (d.monitoring || {}) : deriveMonitoring(d);
}

// Known MonitoringOverview metrics rendered as instrument tiles, in display order.
// `sim_success_rate` is rendered as a gauge (handled separately); everything else
// not listed here falls through to the #monitoring-list table fallback.
const MONITORING_TILES = [
  { key: 'dataset_count', token: 'neutral' },
  { key: 'episode_count', token: 'neutral' },
  { key: 'queued_jobs', token: 'neutral' },
  { key: 'running_jobs', token: 'info' },
  { key: 'active_model_id', token: 'ok', kind: 'id' },
  { key: 'active_deployments', token: 'ok' },
  { key: 'open_learning_items', token: 'warn' },
  { key: 'recent_audit_events', token: 'neutral' },
];
const MONITORING_TILE_KEYS = new Set(MONITORING_TILES.map((tile) => tile.key));

function renderMonitoring(monitoring) {
  const board = document.getElementById('monitoring-board');
  const fallback = document.getElementById('monitoring-list');
  if (!board) return;

  const source = state.live ? 'API' : '演示数据';
  const numericTiles = MONITORING_TILES
    .filter((tile) => tile.kind !== 'id')
    .map((tile) => Number(monitoring[tile.key]))
    .filter((num) => Number.isFinite(num) && num > 0);
  const maxNumeric = numericTiles.length ? Math.max(...numericTiles) : 0;

  const tilesHtml = MONITORING_TILES
    .filter((tile) => monitoring[tile.key] !== undefined && monitoring[tile.key] !== null)
    .map((tile) => {
      const rawValue = monitoring[tile.key];
      const label = LABELS[tile.key] || tile.key;
      if (tile.kind === 'id') {
        const display = String(rawValue) || '—';
        const present = Boolean(rawValue);
        const barWidth = present ? 100 : 0;
        return monTile(tile.token, label, escapeHtml(display), '', barWidth);
      }
      const numeric = Number(rawValue);
      const safeNumeric = Number.isFinite(numeric) ? numeric : 0;
      const barWidth = maxNumeric > 0 ? Math.round((safeNumeric / maxNumeric) * 100) : 0;
      return monTile(tile.token, label, escapeHtml(String(rawValue ?? 0)), '', barWidth);
    })
    .join('');

  let gaugeHtml = '';
  if (monitoring.sim_success_rate !== undefined && monitoring.sim_success_rate !== null) {
    const rate = Number(monitoring.sim_success_rate);
    const safeRate = Number.isFinite(rate) ? Math.min(Math.max(rate, 0), 1) : 0;
    const pct = Math.round(safeRate * 100);
    gaugeHtml = `<div class="mon-gauge">`
      + `<div class="mon-gauge__head">`
      + `<span class="mon-gauge__label">${escapeHtml(LABELS.sim_success_rate)}</span>`
      + `<span class="mon-gauge__value">${pct}%</span>`
      + `</div>`
      + `<div class="mon-gauge__track"><div class="mon-gauge__fill" style="width:${pct}%"></div></div>`
      + `<div class="mon-gauge__scale"><span>0</span><span>50</span><span>100</span></div>`
      + `</div>`;
  }

  if (!tilesHtml && !gaugeHtml) {
    board.innerHTML = '';
    board.hidden = true;
  } else {
    board.innerHTML = tilesHtml + gaugeHtml;
    board.hidden = false;
  }

  // Unknown metrics (not handled as a tile or the gauge) keep the accessible
  // table fallback so nothing from the backend is silently dropped.
  const unknownEntries = Object.entries(monitoring).filter(
    ([key]) => !MONITORING_TILE_KEYS.has(key) && key !== 'sim_success_rate',
  );
  if (unknownEntries.length) {
    if (fallback) fallback.hidden = false;
    table('monitoring-list', ['信号', '数值', '来源', '状态'], unknownEntries.map(([key, val]) => [
      LABELS[key] || key,
      String(val ?? ''),
      source,
      tag('current'),
    ]));
    return;
  }
  // No tiles, no gauge, no unknown metrics (e.g. degraded-live with monitoring
  // unavailable -> {}): preserve the original empty-state instead of a blank board.
  if (!tilesHtml && !gaugeHtml) {
    if (fallback) fallback.hidden = false;
    table('monitoring-list', ['信号', '数值', '来源', '状态'], []);
    return;
  }
  if (fallback) { fallback.innerHTML = ''; fallback.hidden = true; }
}

function monTile(token, label, valueHtml, unitHtml, barWidth) {
  const width = Math.min(Math.max(Number(barWidth) || 0, 0), 100);
  const unit = unitHtml ? `<span class="mon-unit">${unitHtml}</span>` : '';
  return `<div class="mon-tile mon-tile--${token}">`
    + `<div class="mon-tile__label">${escapeHtml(label)}</div>`
    + `<div class="mon-tile__value">${valueHtml}${unit}</div>`
    + `<div class="mon-tile__bar"><span style="width:${width}%"></span></div>`
    + `</div>`;
}

function useLocal(collection, item) {
  state.data[collection].push(item);
  renderAll();
}

function useLocalWithAudit(collection, item, action, resource, detail = '') {
  state.data[collection].push(item);
  appendLocalAudit(action, resource, detail);
  persistDemoState();
  renderAll();
}

function incrementLocalDatasetEpisodeCount(datasetId) {
  state.data.datasets.forEach((dataset) => {
    if (dataset.id === datasetId || dataset.name === datasetId) {
      dataset.episode_count = Number(dataset.episode_count || 0) + 1;
    }
  });
}

function findDataset(identifier) {
  return state.data.datasets.find((dataset) => dataset.id === identifier || dataset.name === identifier);
}

function findEpisode(identifier) {
  return (state.data.episodes || []).find((episode) => episode.id === identifier || episode.episode_id === identifier);
}

function findModel(identifier) {
  return state.data.models.find((model) => model.id === identifier || model.name === identifier || model.version === identifier);
}

function requireDataset(identifier, fieldId = 'dataset-name') {
  const dataset = findDataset(identifier);
  if (!dataset) throw new FieldValidationError(fieldId, `未找到数据集：${identifier}`);
  return dataset;
}

function requireEpisode(identifier, fieldId = 'episode-id') {
  const episode = findEpisode(identifier);
  if (!episode) throw new FieldValidationError(fieldId, `未找到片段：${identifier}`);
  return episode;
}

function requireModel(identifier, fieldId = 'model-name') {
  const model = findModel(identifier);
  if (!model) throw new FieldValidationError(fieldId, `未找到模型：${identifier}`);
  return model;
}

function requireEpisodeInDataset(datasetIdentifier, episodeIdentifier) {
  // Mirror the backend's dataset-SCOPED episode resolution: two datasets may each
  // hold 'episode_000000', so resolve the episode WITHIN the resolved dataset
  // rather than via the global findEpisode (which would bind to another dataset's
  // identically-named episode and falsely reject the second dataset's episode).
  const dataset = requireDataset(datasetIdentifier, 'annotation-dataset');
  const allowed = [dataset.id, dataset.name, datasetIdentifier];
  const episode = (state.data.episodes || []).find((ep) => (
    allowed.includes(ep.dataset_id) && (ep.id === episodeIdentifier || ep.episode_id === episodeIdentifier)
  ));
  if (!episode) {
    // Distinguish "exists elsewhere" (cross-dataset) from "missing entirely" only
    // in message; both are an annotation-episode field error.
    throw new FieldValidationError('annotation-episode', `片段 ${episodeIdentifier} 不属于数据集 ${datasetIdentifier}`);
  }
}

function requireNewDatasetIdentity(name, storageUri) {
  const duplicate = state.data.datasets.find((dataset) => dataset.name === name || dataset.storage_uri === storageUri);
  if (duplicate) throw new FieldValidationError('dataset-name', `数据集已存在：${duplicate.name}`);
}

function requireNewEpisodeIdentity(datasetIdentifier, episodeId) {
  // Mirror the backend's dataset-SCOPED create_episode uniqueness: an episode id
  // may legitimately repeat across datasets, so only reject a duplicate WITHIN the
  // target dataset (resolve the dataset first, then match its episodes) instead of
  // the global findEpisode, which would falsely reject a valid id in another dataset.
  const dataset = requireDataset(datasetIdentifier, 'episode-dataset');
  const allowed = [dataset.id, dataset.name, datasetIdentifier];
  const duplicate = (state.data.episodes || []).find((ep) => (
    allowed.includes(ep.dataset_id) && (ep.id === episodeId || ep.episode_id === episodeId)
  ));
  if (duplicate) throw new FieldValidationError('episode-id', `数据集 ${datasetIdentifier} 中已存在片段：${episodeId}`);
}

function requireNewLearningIdentity(episodeId, reason, priority, datasetId) {
  // Dedup tuple now includes the dataset (Fix item 9): the same episode_id may
  // legitimately recur across datasets, so only reject an ACTIVE duplicate scoped
  // to the same dataset when one is provided. (When datasetId is undefined the
  // dataset clause collapses to true, preserving the prior episode-only contract.)
  const duplicate = state.data.learning_queue.find((item) => (
    item.episode_id === episodeId
    && item.reason === reason
    && item.priority === priority
    && (datasetId === undefined || item.dataset_id === datasetId)
    && ['queued', 'running', 'open'].includes(item.status || 'queued')
  ));
  if (duplicate) throw new FieldValidationError('learning-episode', `学习队列已存在：${episodeId}`);
}

function assertOfflineReference(liveWrite, check) {
  if (!liveWrite) check();
}

async function commitLiveWrite(operation) {
  // INVARIANT (Fix item 5): a live write failure must surface as an ERROR — it
  // must NOT be masked as a 'saved to local demo' success. We deliberately do
  // NOT wrap operation() in a try/catch that falls back to useLocal/persistDemoState:
  // any rejection propagates to runAction's shared catch, which shows the error
  // and leaves no false local-success. Local fallback only ever happens at LOAD
  // time (loadLiveState throws -> loadDemoState), for genuine connectivity loss.
  await operation();
  await refreshState({ preserveLiveOnFailure: true });
}

async function runAction(action) {
  clearFieldErrors();
  try {
    if (action === 'reset-demo') {
      await resetDemoState();
      return;
    }
    if (!state.ready && action !== 'refresh-monitoring') {
      setStatus(state.live, '平台数据仍在加载，稍后再试');
      return;
    }

    const liveWrite = canUseLiveWrites(action);
    if (state.live && !liveWrite && !NON_WRITE_ACTIONS.has(action)) {
      setStatus(true, writeBlockReason(action));
      return;
    }

    switch (action) {
      case 'create-dataset': {
        const datasetName = textInput('dataset-name', '数据集名称');
        const storageUri = textInput('dataset-uri', '存储 URI', 500);
        assertOfflineReference(liveWrite, () => requireNewDatasetIdentity(datasetName, storageUri));
        const payload = {
          name: datasetName,
          modality: value('dataset-modality'),
          robot_type: textInput('dataset-robot', '机器人类型', 80),
          storage_uri: storageUri,
          description: '由静态运营台创建。',
        };
        if (liveWrite) {
          await commitLiveWrite(() => apiWrite(API.datasets, payload));
        } else {
          const result = { id: `demo-${Date.now()}`, episode_count: 0, created_at: new Date().toISOString(), ...payload };
          useLocalWithAudit('datasets', result, 'dataset.create', result.id, result.name);
        }
        break;
      }
      case 'create-episode': {
        const datasetId = textInput('episode-dataset', '片段数据集');
        const episodeId = textInput('episode-id', '片段 ID');
        const payload = {
          dataset_id: datasetId,
          episode_id: episodeId,
          robot_cell: textInput('episode-cell', '机器人单元'),
          frame_count: numberInput('episode-frames', '帧数', 1, 1000000),
        };
        assertOfflineReference(liveWrite, () => {
          requireDataset(datasetId, 'episode-dataset');
          requireNewEpisodeIdentity(datasetId, episodeId);
        });
        if (liveWrite) {
          await commitLiveWrite(() => apiWrite(API.episodes, payload));
        } else {
          const result = { id: `ep-${Date.now()}`, created_at: new Date().toISOString(), ...payload };
          incrementLocalDatasetEpisodeCount(payload.dataset_id);
          useLocalWithAudit('episodes', result, 'episode.create', result.id, result.episode_id);
        }
        break;
      }
      case 'start-import': {
        const payload = { source_uri: textInput('dataset-uri', '存储 URI', 500), dataset_name: textInput('dataset-name', '数据集名称'), format: 'lerobot' };
        if (liveWrite) {
          await commitLiveWrite(() => apiWrite(API.imports, payload));
        } else {
          const result = { id: `imp-${Date.now()}`, status: 'queued', created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...payload };
          useLocalWithAudit('imports', result, 'import.create', result.id, result.source_uri);
        }
        break;
      }
      case 'save-annotation': {
        const datasetId = textInput('annotation-dataset', '标注数据集');
        const episodeId = textInput('annotation-episode', '标注片段');
        // Labels are the REAL user-authored trajectory segments, collected from
        // the annotation viewer (I/O marks + number-key skills) through the
        // window.annoCollectLabels bridge — not a hardcoded demo constant.
        const labels = (typeof window.annoCollectLabels === 'function' ? window.annoCollectLabels() : []);
        // Zero authored segments -> loud no-op: a FieldValidationError lands in the
        // shared catch (sets the inline field error + status) and we never write.
        if (labels.length === 0) {
          throw new FieldValidationError('annotation-episode', '请先用 I/O 标记至少一个分段');
        }
        const payload = {
          dataset_id: datasetId,
          episode_id: episodeId,
          task_type: 'trajectory_segment',
          assignee: textInput('annotation-assignee', '负责人'),
          status: value('annotation-status'),
          labels,
        };
        assertOfflineReference(liveWrite, () => requireEpisodeInDataset(datasetId, episodeId));
        if (liveWrite) {
          await commitLiveWrite(() => apiWrite(API.annotation, payload));
        } else {
          const result = { id: `ann-${Date.now()}`, label_count: payload.labels.length, updated_at: new Date().toISOString(), ...payload };
          useLocalWithAudit('annotation_tasks', result, 'annotation.save', result.id, result.episode_id);
        }
        break;
      }
      case 'start-training': {
        const datasetId = textInput('training-dataset', '训练数据集');
        const payload = { name: textInput('training-name', '训练任务'), dataset_id: datasetId, base_model: textInput('training-base', '基础模型'), optimizer: value('training-optimizer') };
        assertOfflineReference(liveWrite, () => requireDataset(datasetId, 'training-dataset'));
        // QC gate is WARN-ONLY (Fix item 8): if the resolved dataset has not passed
        // the QC gate (trained_ready falsy), warn but PROCEED with the write — do not
        // block. findDataset is non-throwing so a missing dataset stays the offline
        // reference check's / the backend's concern, not this warning's.
        const trainingDataset = findDataset(datasetId);
        if (trainingDataset && !trainingDataset.trained_ready) {
          window.toast('该数据集尚未通过 QC 门禁（仍可继续训练）', true);
        }
        if (liveWrite) {
          await commitLiveWrite(() => apiWrite(API.training, payload));
        } else {
          const result = { id: `train-${Date.now()}`, status: 'queued', created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...payload };
          useLocalWithAudit('training_jobs', result, 'training.create', result.id, result.name);
        }
        break;
      }
      case 'activate-model': {
        const payload = { name: textInput('model-name', '模型名称'), version: textInput('model-version', '模型版本', 80), artifact_uri: textInput('model-uri', '产物 URI', 500), metrics: { success: 0.82 } };
        if (liveWrite) {
          try {
            const created = await apiWrite(API.models, payload);
            await apiWrite(`${API.models}/${created.id}/activate`, {}, 'POST');
          } finally {
            await refreshState({ preserveLiveOnFailure: true });
          }
        } else {
          const result = { id: `model-${Date.now()}`, active: true, created_at: new Date().toISOString(), ...payload };
          state.data.models.forEach((model) => { model.active = false; });
          useLocalWithAudit('models', result, 'model.activate', result.id, result.version);
        }
        break;
      }
      case 'start-simulation': {
        const modelId = textInput('simulation-model', '仿真模型');
        const payload = { scenario: textInput('simulation-scenario', '场景'), model_id: modelId, simulator: value('simulation-simulator'), sim2real_metric: textInput('simulation-metric', '仿真指标') };
        assertOfflineReference(liveWrite, () => requireModel(modelId, 'simulation-model'));
        if (liveWrite) {
          await commitLiveWrite(() => apiWrite(API.simulation, payload));
        } else {
          const result = { id: `sim-${Date.now()}`, status: 'queued', created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...payload };
          useLocalWithAudit('simulation_jobs', result, 'simulation.create', result.id, result.scenario);
        }
        break;
      }
      case 'create-deployment': {
        const modelId = textInput('deployment-model', '部署模型');
        const payload = { model_id: modelId, target: textInput('deployment-target', '部署目标'), environment: textInput('deployment-env', '部署环境') };
        assertOfflineReference(liveWrite, () => requireModel(modelId, 'deployment-model'));
        if (liveWrite) {
          await commitLiveWrite(() => apiWrite(API.deployment, payload));
        } else {
          const result = { id: `dep-${Date.now()}`, status: 'queued', created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...payload };
          useLocalWithAudit('deployments', result, 'deployment.create', result.id, result.target);
        }
        break;
      }
      case 'enqueue-learning': {
        const episodeId = textInput('learning-episode', '学习片段');
        const datasetId = textInput('learning-dataset', '所属数据集');
        const reason = textInput('learning-reason', '学习原因', 240);
        const priority = value('learning-priority');
        assertOfflineReference(liveWrite, () => {
          requireEpisode(episodeId, 'learning-episode');
          requireNewLearningIdentity(episodeId, reason, priority, datasetId);
        });
        // dataset_id key EXACTLY as the backend field expects (Fix item 9 frontend
        // half). The backend LearningQueueItemCreate now carries dataset_id and the
        // enqueue route resolves the episode WITHIN that dataset + dedups on it, so
        // live POSTs succeed. NOTE: the backend resolves the episode dataset-scoped
        // while this offline path resolves it globally (requireEpisode), so a default
        // pair where the episode is not in the selected dataset can pass offline yet
        // 422 live — inherent to the stricter backend scoping, out of item-9 scope.
        const payload = { episode_id: episodeId, dataset_id: datasetId, reason, priority };
        if (liveWrite) {
          await commitLiveWrite(() => apiWrite(API.learning, payload));
        } else {
          const result = { id: `learn-${Date.now()}`, status: 'queued', created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...payload };
          useLocalWithAudit('learning_queue', result, 'learning.enqueue', result.id, result.reason);
        }
        break;
      }
      case 'refresh-monitoring':
        await refreshState();
        break;
      case 'write-audit': {
        const payload = { action: textInput('audit-action', '审计动作'), resource: textInput('audit-resource', '审计资源'), detail: textInput('audit-detail', '审计详情', 500) };
        if (liveWrite) {
          await commitLiveWrite(() => apiWrite(API.audit, payload));
        } else {
          const principal = currentPrincipal();
          const result = { id: `audit-${Date.now()}`, actor: principal.actor, role: principal.role, created_at: new Date().toISOString(), ...payload };
          useLocal('audit_events', result);
          persistDemoState();
        }
        break;
      }
      case 'save-settings': {
        const payload = {
          retention_days: numberInput('settings-retention', '保留天数', 1, 3650),
          active_robot_fleet: textInput('settings-fleet', '机器人集群'),
          offline_mode: value('settings-offline') === 'true',
          approval_required_for_edge: value('settings-approval') === 'true',
        };
        if (liveWrite) {
          await commitLiveWrite(() => apiWrite(API.system, payload, 'PATCH'));
        } else {
          state.data.system_settings = payload;
          appendLocalAudit('system.settings', 'settings', '设置已更新');
          persistDemoState();
          renderAll();
        }
        break;
      }
    }
    // Reached only when the switch completed without an early return or throw:
    // the write (live or offline) landed. Callers (annotation passAndAdvance) gate
    // queue advance + the "已通过" toast on this truthy result.
    return true;
  } catch (error) {
    if (error instanceof FieldValidationError) {
      setFieldError(error.fieldId, error.message);
    }
    setStatus(state.live, `操作失败：${error.message}`);
    // The error was swallowed (status/field error shown) but NO write landed —
    // signal that to callers so they never advance/toast on a failed save.
    return false;
  }
}

/* ===========================================================================
   §1  SHELL — helpers, icons, nav, sparkline, toast/save, router
   =========================================================================== */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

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
const svg = (path) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;

const NAV = [
  { id:'overview', name:'总览' }, { div:'采集与标注' },
  { id:'data', name:'数据' }, { id:'annotation', name:'标注', badge:'annotation' }, { div:'训练与模型' },
  { id:'training', name:'训练' }, { id:'models', name:'模型' }, { id:'simulation', name:'Sim2Real' }, { div:'部署与运维' },
  { id:'deployment', name:'部署' }, { id:'learning', name:'学习', badge:'learning' }, { id:'monitoring', name:'监控' }, { div:'系统' },
  { id:'audit', name:'审计' }, { id:'system', name:'系统' },
];
const META = {
  overview:['总览','运行总览看板'], data:['数据','多模态数据管理'],
  annotation:['标注','warehouse-pick-v1 / episode-000042'], training:['训练','模型训练与优化'],
  models:['模型','模型版本管理'], simulation:['Sim2Real','仿真与虚实转换'],
  deployment:['部署','边缘推理部署'], learning:['学习','在线微调与学习'],
  monitoring:['监控','可视化监控看板'], audit:['审计','日志与审计'], system:['系统','系统管理'],
};
const MODULE_IDS = ['overview', 'data', 'annotation', 'training', 'models', 'simulation', 'deployment', 'learning', 'monitoring', 'audit', 'system'];

let activeModule = 'overview';

function spark(points, w = 64, h = 22) {
  if (!points || points.length < 2) points = [0, 0];
  const max = Math.max(...points), min = Math.min(...points);
  const P = points.map((v, i) => ({ x: (i / (points.length - 1)) * (w - 3) + 1.5, y: h - 3 - ((v - min) / ((max - min) || 1)) * (h - 6) }));
  const line = P.map((p) => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ');
  const area = 'M' + P[0].x.toFixed(1) + ',' + (h - 0.5) + ' ' + P.map((p) => 'L' + p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ') + ' L' + P[P.length - 1].x.toFixed(1) + ',' + (h - 0.5) + ' Z';
  const last = P[P.length - 1];
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><path d="${area}" fill="currentColor" opacity=".13"></path><polyline points="${line}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"></polyline><circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="1.8" fill="currentColor"></circle></svg>`;
}

let saveTimer = null, toastTimer = null;
window.toast = function toast(text, warn) {
  const node = $('#toast');
  $('#toast-text').textContent = text;
  node.classList.toggle('warn', !!warn);
  node.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('show'), 2600);
};
window.flashSave = function flashSave(message) {
  const chip = $('#savechip');
  chip.classList.remove('saved');
  chip.classList.add('saving');
  $('#save-text').textContent = '保存中…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    chip.classList.remove('saving');
    chip.classList.add('saved');
    $('#save-text').textContent = '已保存 · 刚刚';
    if (message) window.toast(message);
  }, 650);
};

/* ----------------------------- shared modal ------------------------------ */
let modalSubmitHandler = null;
function openModal({ title, bodyHtml, submitLabel = '保存', onSubmit, submitAction = null, onOpen }) {
  const backdrop = $('#backdrop');
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = bodyHtml;
  const submitBtn = $('#modal-submit');
  submitBtn.textContent = submitLabel;
  // RBAC: reflect the action's block reason on the submit button (runAction still backstops it).
  if (submitAction) {
    const reason = writeBlockReason(submitAction);
    submitBtn.disabled = !state.ready || Boolean(reason);
    submitBtn.title = reason || '';
  } else {
    submitBtn.disabled = false;
    submitBtn.title = '';
  }
  modalSubmitHandler = onSubmit;
  backdrop.classList.add('show');
  if (typeof onOpen === 'function') onOpen();
  const firstField = $('#modal-body input, #modal-body select, #modal-body textarea');
  if (firstField) firstField.focus();
}
function closeModal() {
  $('#backdrop').classList.remove('show');
  modalSubmitHandler = null;
}

/* -------------------------------- router --------------------------------- */
function buildRail() {
  const badgeCount = (id) => {
    if (!state.data) return 0;
    if (id === 'annotation') return (state.data.annotation_tasks || []).filter((t) => ['review', 'rework', 'open'].includes(t.status)).length;
    if (id === 'learning') return (state.data.learning_queue || []).filter((t) => ['queued', 'open', 'running'].includes(t.status)).length;
    return 0;
  };
  const toggle = `<button class="rail-toggle" id="rail-toggle" type="button" aria-label="展开/收起侧栏" aria-expanded="false" title="展开侧栏"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"></path></svg></button>`;
  $('#rail').innerHTML = toggle + NAV.map((entry) => entry.div
    ? `<div class="grp-div"><span class="grp-label">${escapeHtml(entry.div)}</span></div>`
    : `<button class="rail-item" role="tab" data-go="${entry.id}" aria-selected="false">${svg(ICON[entry.id])}${entry.badge ? `<span class="badge" data-badge="${entry.badge}" hidden></span>` : ''}<span class="tip">${escapeHtml(entry.name)}</span></button>`).join('');
  syncRailBadges();
}

/* expandable rail (icon-only ⇄ labelled), persisted in localStorage */
const RAIL_KEY = 'embodied.rail_expanded';
function applyRailExpanded(expanded) {
  document.querySelector('.body')?.classList.toggle('rail-expanded', expanded);
  const t = $('#rail-toggle');
  if (t) { t.setAttribute('aria-expanded', String(expanded)); t.title = expanded ? '收起侧栏' : '展开侧栏'; }
}
function toggleRail() {
  const expanded = !document.querySelector('.body')?.classList.contains('rail-expanded');
  applyRailExpanded(expanded);
  try { localStorage.setItem(RAIL_KEY, expanded ? '1' : '0'); } catch (e) { /* storage may be blocked */ }
}
function restoreRail() {
  let expanded = false;
  try { expanded = localStorage.getItem(RAIL_KEY) === '1'; } catch (e) { /* ignore */ }
  applyRailExpanded(expanded);
}

function syncRailBadges() {
  $$('#rail .badge').forEach((badge) => {
    const id = badge.dataset.badge;
    let count = 0;
    if (state.data) {
      if (id === 'annotation') count = (state.data.annotation_tasks || []).filter((t) => ['review', 'rework', 'open'].includes(t.status)).length;
      if (id === 'learning') count = (state.data.learning_queue || []).filter((t) => ['queued', 'open', 'running'].includes(t.status)).length;
    }
    badge.hidden = count === 0;
  });
}

function ensureModule(id) {
  let module = $('#m-' + id);
  if (module) return module;
  module = document.createElement('section');
  module.className = 'module scroll';
  module.id = 'm-' + id;
  module.dataset.module = id;
  module.dataset.screenLabel = META[id][0];
  module.setAttribute('role', 'tabpanel');
  module.setAttribute('aria-label', META[id][0]);
  $('#content').appendChild(module);
  return module;
}

function go(id, { updateHash = true } = {}) {
  if (!MODULE_IDS.includes(id)) id = 'overview';
  activeModule = id;
  $$('.rail-item').forEach((b) => {
    const on = b.dataset.go === id;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  $$('.module').forEach((m) => m.classList.remove('on'));
  ensureModule(id).classList.add('on');
  // aria-controls is set on activation (not in buildRail) so the referenced
  // tabpanel — created lazily by ensureModule above — always exists, never dangles.
  $(`.rail-item[data-go="${id}"]`)?.setAttribute('aria-controls', 'm-' + id);
  $('#t-h1').textContent = META[id][0];
  $('#t-crumb').innerHTML = id === 'annotation'
    ? 'warehouse-pick-v1 / <span class="mono">episode-000042</span>'
    : escapeHtml(META[id][1]);
  renderActive();
  if (id === 'annotation' && window.annoOnShow) window.annoOnShow();
  if (updateHash) history.replaceState(null, '', '#' + id);
}

/* ===========================================================================
   §2  CONFIG-DRIVEN LIST MODULES
   =========================================================================== */
const num = (v) => Number(v ?? 0) || 0;
function relTime(iso) {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
  return formatSavedAge(new Date(ms).toISOString());
}

// API key per collection — used to build the status-transition / activate URLs
// off the preserved API map (e.g. `${API.training}/${id}/status`). `data` keeps
// its bespoke renderer (QC / trained-ready / import) from Stage 1.
const COLLECTION_API = {
  imports: API.imports,
  training_jobs: API.training,
  simulation_jobs: API.simulation,
  deployments: API.deployment,
  learning_queue: API.learning,
  models: API.models,
};

// Client mirror of backend JOB_TRANSITIONS (routes.py) — used ONLY to build the
// row menu of *legal* next states; the backend 409 still backstops every PATCH.
const JOB_TRANSITIONS = {
  queued: ['running', 'failed', 'cancelled'],
  running: ['succeeded', 'failed', 'cancelled'],
  failed: ['queued'],
  cancelled: ['queued'],
  succeeded: [],
};

// Per-module descriptors. Stage 1 fully wires `data` with its bespoke renderer;
// the six below share renderListModule(id), reading LIVE state.data[collection].
// `rbacAction` is an EXISTING ACTION_ROLES key whose allowed roles match the
// backend dependency for that module's transitions (the backend 403 is the
// source of truth) — an unmapped action string would make writeBlockReason()
// report "no permission" for everyone. Learning transitions are ml-roled on the
// backend (update_learning_item_status uses ml_actor), so they gate on
// 'start-training', NOT the annotator-roled 'enqueue-learning'.
const MODULES = {
  data: {
    collection: 'datasets',
    eyebrow: '多模态数据管理',
    title: '数据集接入与片段登记',
    sub: '先看数据 · 创建与导入在弹窗中完成，列表保持干净',
    unit: '个数据集',
  },
  training: {
    collection: 'training_jobs',
    eyebrow: '模型训练与优化',
    title: '策略微调任务',
    sub: 'LoRA / QLoRA / 蒸馏 · 状态机与产物登记',
    unit: '个训练任务',
    createAction: 'start-training',
    createLabel: '创建训练任务',
    rbacAction: 'start-training',
    transitions: true,
    searchText: (j) => `${j.name} ${j.base_model} ${j.dataset_id} ${j.optimizer} ${j.status}`,
    metrics: (d) => jobMetrics(d.training_jobs, '训练任务'),
    // render() returns RAW values — renderListTable escapes plain strings once.
    columns: [
      { label: '任务', sort: 'name', strong: true, render: (j) => j.name || j.id },
      { label: '基础模型', dim: true, render: (j) => j.base_model || '' },
      { label: '优化器', render: (j) => LABELS[j.optimizer] || j.optimizer || '' },
      { label: '数据集', dim: true, render: (j) => j.dataset_id || '' },
      { label: '状态', render: (j) => tag(j.status) },
      { label: '更新', sort: 'updated', dim: true, render: (j) => relTime(j.updated_at || j.created_at) },
    ],
    createFields: () => `
      <div class="field"><label>任务名称</label><input class="input" id="training-name" value="rt-policy-smoke"></div>
      <div class="field two"><div><label>训练数据集</label><input class="input" id="training-dataset" value="${escapeHtml(firstName('datasets', 'warehouse-pick-v1'))}"></div>
        <div><label>基础模型</label><input class="input" id="training-base" value="rt-2-x"></div></div>
      <div class="field"><label>优化器</label><select class="sel" id="training-optimizer">${optionList([['lora', 'LoRA'], ['qlora', 'QLoRA'], ['distillation', '蒸馏'], ['full', '全量训练']])}</select></div>
      <p class="hint">数据集需已存在；任务以排队状态进入状态机</p>`,
  },
  models: {
    collection: 'models',
    eyebrow: '模型版本管理',
    title: '模型仓库与发布版本',
    sub: '版本登记 · 单一激活版本 · 引用完整性校验',
    unit: '个模型版本',
    createAction: 'activate-model',
    createLabel: '登记并激活模型',
    rbacAction: 'activate-model',
    activate: true,
    searchText: (m) => `${m.name} ${m.version} ${m.artifact_uri} ${m.active ? 'active' : ''}`,
    metrics: (d) => modelMetrics(d.models),
    columns: [
      { label: '模型', sort: 'name', strong: true, render: (m) => m.name || m.id },
      { label: '版本', dim: true, render: (m) => m.version || '' },
      { label: '成功率', num: true, render: (m) => fmtMetric(m.metrics && m.metrics.success) },
      { label: '产物', dim: true, render: (m) => m.artifact_uri || '' },
      { label: '状态', render: (m) => (m.active ? tag('active') : tag('set')) },
      { label: '更新', sort: 'updated', dim: true, render: (m) => relTime(m.created_at) },
    ],
    createFields: () => `
      <div class="field"><label>模型名称</label><input class="input" id="model-name" value="mobile-policy"></div>
      <div class="field two"><div><label>版本</label><input class="input" id="model-version" value="1.2.0"></div>
        <div><label>产物 URI</label><input class="input" id="model-uri" value="models://mobile-policy/1.2.0"></div></div>
      <p class="hint">登记后立即激活为当前发布版本（单一激活）</p>`,
  },
  simulation: {
    collection: 'simulation_jobs',
    eyebrow: '仿真与虚实转换',
    title: 'Sim2Real 场景验证',
    sub: 'Isaac / MuJoCo / ManiSkill · 虚实差距追踪',
    unit: '个仿真任务',
    createAction: 'start-simulation',
    createLabel: '创建仿真任务',
    rbacAction: 'start-simulation',
    transitions: true,
    searchText: (j) => `${j.scenario} ${j.model_id} ${j.simulator} ${j.sim2real_metric || ''} ${j.status}`,
    metrics: (d) => jobMetrics(d.simulation_jobs, '仿真任务'),
    columns: [
      { label: '场景', sort: 'scenario', strong: true, render: (j) => j.scenario || j.id },
      { label: '模拟器', render: (j) => j.simulator || '' },
      { label: '模型', dim: true, render: (j) => j.model_id || '' },
      { label: '虚实指标', dim: true, render: (j) => j.sim2real_metric || '—' },
      { label: '状态', render: (j) => tag(j.status) },
      { label: '更新', sort: 'updated', dim: true, render: (j) => relTime(j.updated_at || j.created_at) },
    ],
    createFields: () => `
      <div class="field"><label>场景</label><input class="input" id="simulation-scenario" value="bin-pick-distractors"></div>
      <div class="field two"><div><label>仿真模型</label><input class="input" id="simulation-model" value="${escapeHtml(firstName('models', 'mobile-policy'))}"></div>
        <div><label>模拟器</label><select class="sel" id="simulation-simulator">${optionList([['isaac', 'Isaac'], ['mujoco', 'MuJoCo'], ['gazebo', 'Gazebo'], ['maniskill', 'ManiSkill']])}</select></div></div>
      <div class="field"><label>虚实差距指标</label><input class="input" id="simulation-metric" value="grasp transfer gap"></div>
      <p class="hint">模型需已存在；任务进入排队状态机</p>`,
  },
  deployment: {
    collection: 'deployments',
    eyebrow: '边缘推理部署',
    title: '机器人目标发布队列',
    sub: '边缘硬件灰度与审批 · 状态机驱动',
    unit: '个部署任务',
    createAction: 'create-deployment',
    createLabel: '创建部署',
    rbacAction: 'create-deployment',
    transitions: true,
    searchText: (j) => `${j.target} ${j.environment} ${j.model_id} ${j.status}`,
    metrics: (d) => jobMetrics(d.deployments, '部署任务'),
    columns: [
      { label: '目标', sort: 'target', strong: true, render: (j) => j.target || j.id },
      { label: '环境', render: (j) => j.environment || '' },
      { label: '模型', dim: true, render: (j) => j.model_id || '' },
      { label: '状态', render: (j) => tag(j.status) },
      { label: '更新', sort: 'updated', dim: true, render: (j) => relTime(j.updated_at || j.created_at) },
    ],
    createFields: () => `
      <div class="field"><label>部署模型</label><input class="input" id="deployment-model" value="${escapeHtml(firstName('models', 'mobile-policy'))}"></div>
      <div class="field two"><div><label>部署目标</label><input class="input" id="deployment-target" value="jetson-orin"></div>
        <div><label>部署环境</label><input class="input" id="deployment-env" value="warehouse-a"></div></div>
      <p class="hint">模型需已存在；发布任务进入灰度队列</p>`,
  },
  learning: {
    collection: 'learning_queue',
    eyebrow: '在线微调与学习',
    title: '困难样本回流队列',
    sub: '按优先级回流在线微调 · 原因标注',
    unit: '个回流样本',
    createAction: 'enqueue-learning',
    createLabel: '加入回流队列',
    rbacAction: 'enqueue-learning',
    transitions: true,
    // Backend gates learning-status PATCH on ml_actor, NOT the enqueue role.
    transitionRbacAction: 'start-training',
    searchText: (j) => `${j.episode_id} ${j.reason} ${j.priority} ${j.status}`,
    metrics: (d) => learningMetrics(d.learning_queue),
    columns: [
      { label: '片段', sort: 'episode_id', strong: true, render: (j) => j.episode_id || j.id },
      { label: '原因', render: (j) => j.reason || '' },
      { label: '优先级', render: (j) => tag(j.priority) },
      { label: '状态', render: (j) => tag(j.status) },
      { label: '更新', sort: 'updated', dim: true, render: (j) => relTime(j.updated_at || j.created_at) },
    ],
    createFields: () => `
      <div class="field"><label>学习片段</label><input class="input" id="learning-episode" value="${escapeHtml(firstField('episodes', 'episode_id', 'episode-000042'))}"></div>
      <div class="field"><label>所属数据集</label><select class="sel" id="learning-dataset">${learningDatasetOptions()}</select></div>
      <div class="field"><label>回流原因</label><input class="input" id="learning-reason" value="滑移恢复失败"></div>
      <div class="field"><label>优先级</label><select class="sel" id="learning-priority">${optionList([['high', '高'], ['normal', '普通'], ['urgent', '紧急'], ['low', '低']])}</select></div>
      <p class="hint">片段需已存在；同一数据集下同一片段的活跃回流不可重复</p>`,
  },
  audit: {
    collection: 'audit_events',
    eyebrow: '日志与审计',
    title: '仅追加的操作记录',
    sub: '不可变事件流 · 按资源回溯变更轨迹',
    unit: '条审计事件',
    createAction: 'write-audit',
    createLabel: '写入审计事件',
    rbacAction: 'write-audit',
    readOnlyRows: true,
    defaultSort: { key: 'updated', dir: -1 },
    searchText: (e) => `${e.actor} ${e.action} ${e.resource} ${e.detail || ''} ${e.role}`,
    metrics: (d) => auditMetrics(d.audit_events),
    columns: [
      { label: '操作者', strong: true, render: (e) => e.actor || 'system' },
      { label: '角色', dim: true, render: (e) => e.role || '' },
      { label: '动作', render: (e) => e.action || '' },
      { label: '资源', dim: true, render: (e) => e.resource || '' },
      { label: '详情', render: (e) => e.detail || '' },
      { label: '时间', sort: 'updated', dim: true, render: (e) => relTime(e.created_at) },
    ],
    createFields: () => `
      <div class="field"><label>审计动作</label><input class="input" id="audit-action" value="manual.note"></div>
      <div class="field"><label>审计资源</label><input class="input" id="audit-resource" value="settings"></div>
      <div class="field"><label>审计详情</label><input class="input" id="audit-detail" value="人工记录"></div>
      <p class="hint">事件不可修改或删除，仅追加</p>`,
  },
};

const LIST_MODULE_IDS = ['training', 'models', 'simulation', 'deployment', 'learning', 'audit'];

/* ---- descriptor helper builders (escaped; read LIVE state.data) ---- */
function optionList(pairs, selected) {
  return pairs.map(([v, t], i) => `<option value="${escapeHtml(v)}"${(selected === undefined ? i === 0 : v === selected) ? ' selected' : ''}>${escapeHtml(t)}</option>`).join('');
}
function firstName(collection, fallback) {
  const item = (state.data?.[collection] || [])[0];
  return item ? (item.name || item.id || fallback) : fallback;
}
function firstField(collection, field, fallback) {
  const item = (state.data?.[collection] || [])[0];
  return item ? (item[field] || fallback) : fallback;
}
// Learning-queue dataset scope (Fix item 9): a <select> of datasets by name so the
// enqueue payload can carry dataset_id. Null-safe: the modal may open before state.
function learningDatasetOptions() {
  const datasets = state.data?.datasets || [];
  if (!datasets.length) return '<option value="" disabled selected>暂无数据集</option>';
  return datasets.map((dset, i) => `<option value="${escapeHtml(dset.name)}"${i === 0 ? ' selected' : ''}>${escapeHtml(dset.name)}</option>`).join('');
}
function fmtMetric(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return `${Math.round(n * 100)}%`;
}
function countByStatus(rows, statuses) {
  const set = new Set(statuses);
  return (rows || []).filter((r) => set.has(r.status)).length;
}
function jobMetrics(rows, unit) {
  rows = rows || [];
  return [
    { l: `${unit}总数`, v: rows.length },
    { l: '运行中', v: countByStatus(rows, ['running']) },
    { l: '排队中', v: countByStatus(rows, ['queued', 'open']) },
    { l: '已完成', v: countByStatus(rows, ['succeeded']) },
  ];
}
function modelMetrics(rows) {
  rows = rows || [];
  const active = rows.find((m) => m.active);
  const best = rows.reduce((acc, m) => Math.max(acc, Number(m.metrics?.success) || 0), 0);
  return [
    { l: '模型版本', v: rows.length },
    { l: '当前激活', v: active ? (active.version || active.name || '—') : '—' },
    { l: '最佳成功率', v: best ? `${Math.round(best * 100)}%` : '—' },
    { l: '未激活', v: rows.filter((m) => !m.active).length },
  ];
}
function learningMetrics(rows) {
  rows = rows || [];
  return [
    { l: '回流样本', v: rows.length },
    { l: '排队中', v: countByStatus(rows, ['queued', 'open']) },
    { l: '高/紧急', v: rows.filter((r) => ['high', 'urgent'].includes(r.priority)).length },
    { l: '运行中', v: countByStatus(rows, ['running']) },
  ];
}
function auditMetrics(rows) {
  rows = rows || [];
  const actors = new Set(rows.map((e) => e.actor).filter(Boolean));
  const last = rows.length ? rows[rows.length - 1] : null;
  return [
    { l: '审计事件', v: rows.length },
    { l: '操作者', v: actors.size },
    { l: '最近动作', v: last ? (last.action || '—') : '—' },
    { l: '最近时间', v: last ? relTime(last.created_at) : '—' },
  ];
}

/* sortable .ui-table state, keyed per collection */
const tableState = {};
function ts(collection) {
  return (tableState[collection] ||= { sortKey: null, sortDir: 1, selected: new Set(), filter: '' });
}

function dataMetrics() {
  const d = state.data, m = monitoringView(d);
  return [
    { l:'数据集', v: m.dataset_count ?? d.datasets.length },
    { l:'片段', v: m.episode_count ?? d.episodes.length },
    { l:'排队任务', v: m.queued_jobs ?? 0 },
    { l:'运行任务', v: m.running_jobs ?? 0 },
  ];
}

function renderMetrics(mountId, metrics) {
  const mount = $('#' + mountId);
  if (!mount) return;
  mount.innerHTML = metrics.map((metric) => {
    const sparkHtml = metric.pts ? spark(metric.pts) : '';
    const delta = metric.d
      ? `<div class="delta ${metric.dir === 'down' ? 'down' : ''}">${metric.dir === 'down' ? '▼' : '▲'} ${escapeHtml(metric.d)}</div>`
      : '';
    return `<div class="metric"><div class="ml">${escapeHtml(metric.l)}</div>
      <div class="mrow"><div class="mv num">${escapeHtml(String(metric.v))}</div>${sparkHtml}</div>${delta}</div>`;
  }).join('');
}

/* ----------------------------- DATA module ------------------------------- */
function dataRowTag(dataset) {
  if (dataset.trained_ready) return tag('active');
  return { trustedHtml: true, value: `<span class="tag"><span class="d"></span>就绪</span>` };
}

function renderDataTable() {
  const collection = 'datasets';
  const s = ts(collection);
  const card = $('#data-table-card');
  if (!card) return;
  let rows = [...(state.data.datasets || [])];
  if (s.filter) {
    const q = s.filter.toLowerCase();
    rows = rows.filter((r) => `${r.id || ''} ${r.name} ${r.modality} ${r.robot_type} ${r.storage_uri}`.toLowerCase().includes(q));
  }
  if (s.sortKey) {
    rows.sort((a, b) => {
      let va, vb;
      if (s.sortKey === 'updated') { va = Date.parse(a.created_at || 0) || 0; vb = Date.parse(b.created_at || 0) || 0; }
      else if (s.sortKey === 'frames') { va = num(a.episode_count); vb = num(b.episode_count); }
      else { va = (a[s.sortKey] ?? '').toString(); vb = (b[s.sortKey] ?? '').toString(); }
      return (va > vb ? 1 : va < vb ? -1 : 0) * s.sortDir;
    });
  }
  // drop selections that no longer exist
  [...s.selected].forEach((id) => { if (!rows.some((r) => (r.id || r.name) === id)) s.selected.delete(id); });

  const sortCls = (key) => s.sortKey === key ? ' sorted' : '';
  const head = `<div class="bulkbar" id="data-bulkbar"${s.selected.size ? '' : ' style="display:none"'}>
      <span><b id="data-bulkn">${s.selected.size}</b> 项已选</span><div class="grow"></div>
      <button class="btn sm" id="data-bulk-qc"${state.live ? '' : ' disabled title="需要连接实时后端"'}>批量 QC</button></div>
    <div class="table-scroll"><table class="ui-table" id="data-table">
      <thead><tr>
        <th style="width:38px"><span class="ck" id="ck-all"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 13 4 4L19 7"></path></svg></span></th>
        <th data-sort="name" class="${sortCls('name')}">名称 <span class="sortc">↕</span></th>
        <th>模态</th><th>机器人</th>
        <th class="num${sortCls('frames')}" data-sort="frames">片段数 <span class="sortc">↕</span></th>
        <th>状态</th><th data-sort="updated" class="${sortCls('updated')}">更新 <span class="sortc">↕</span></th><th style="width:40px"></th>
      </tr></thead><tbody id="data-body"></tbody></table></div>
    <div class="pager"><span id="data-pg-info">第 ${rows.length ? 1 : 0}–${rows.length} 条 · 共 ${rows.length} 条</span>
      <div class="pg"><button disabled>‹</button><button class="on">1</button><button disabled>›</button></div></div>`;
  card.innerHTML = head;

  const body = $('#data-body');
  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="8" class="empty-cell">暂无数据集 · 点击右上角创建</td></tr>`;
  } else {
    body.innerHTML = rows.map((r) => {
      const key = r.id || r.name;
      const st = dataRowTag(r);
      return `<tr data-id="${escapeHtml(key)}">
        <td><span class="ck ${s.selected.has(key) ? 'on' : ''}" data-ck="${escapeHtml(key)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 13 4 4L19 7"></path></svg></span></td>
        <td style="font-weight:550">${escapeHtml(r.name)}</td>
        <td class="dim">${escapeHtml(LABELS[r.modality] || r.modality || '')}</td>
        <td class="dim">${escapeHtml(r.robot_type || '')}</td>
        <td class="num">${escapeHtml(String(r.episode_count ?? 0))}</td>
        <td>${st.value}</td>
        <td class="dim">${escapeHtml(relTime(r.created_at))}</td>
        <td><button class="rowact" data-rowact="${escapeHtml(key)}" title="更多操作" aria-label="更多操作">⋯</button></td></tr>`;
    }).join('');
  }
  bindDataTable(rows);
}

function bindDataTable(rows) {
  const collection = 'datasets';
  const s = ts(collection);
  const refreshSel = () => {
    $$('#data-body .ck').forEach((c) => c.classList.toggle('on', s.selected.has(c.dataset.ck)));
    const all = $('#ck-all');
    if (all) all.classList.toggle('on', rows.length > 0 && rows.every((r) => s.selected.has(r.id || r.name)));
    const bar = $('#data-bulkbar');
    if (bar) {
      bar.style.display = s.selected.size ? '' : 'none';
      const n = $('#data-bulkn'); if (n) n.textContent = s.selected.size;
    }
  };
  $$('#data-body .ck').forEach((c) => c.addEventListener('click', (e) => {
    e.stopPropagation();
    const id = c.dataset.ck;
    s.selected.has(id) ? s.selected.delete(id) : s.selected.add(id);
    refreshSel();
  }));
  const all = $('#ck-all');
  if (all) all.addEventListener('click', () => {
    const everySelected = rows.length > 0 && rows.every((r) => s.selected.has(r.id || r.name));
    if (everySelected) s.selected.clear(); else rows.forEach((r) => s.selected.add(r.id || r.name));
    refreshSel();
  });
  $$('#data-table thead th[data-sort]').forEach((th) => th.addEventListener('click', () => {
    const key = th.dataset.sort;
    if (s.sortKey === key) s.sortDir *= -1; else { s.sortKey = key; s.sortDir = 1; }
    renderDataTable();
  }));
  $$('#data-body .rowact').forEach((btn) => btn.addEventListener('click', (e) => {
    e.stopPropagation();
    openDatasetRowMenu(btn, btn.dataset.rowact);
  }));
  const bulkQc = $('#data-bulk-qc');
  if (bulkQc) bulkQc.addEventListener('click', () => {
    if (!state.live) { window.toast('QC 需要连接实时后端', true); return; }
    [...s.selected].forEach((id) => runDatasetQc(id));
  });
}

/* row action menu (popover) */
let openRowMenu = null;
function closeRowMenu() {
  if (openRowMenu) { openRowMenu.remove(); openRowMenu = null; }
}
function openDatasetRowMenu(anchor, datasetId) {
  closeRowMenu();
  const dataset = (state.data.datasets || []).find((d) => (d.id || d.name) === datasetId) || {};
  const liveOnlyReason = state.live ? '' : '需要连接实时后端';
  const menu = document.createElement('div');
  menu.className = 'rowmenu';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = `
    <button data-act="qc" ${liveOnlyReason ? 'disabled title="' + liveOnlyReason + '"' : ''}>运行 QC</button>
    <button data-act="trained" ${liveOnlyReason ? 'disabled title="' + liveOnlyReason + '"' : ''}>标记可训练</button>
    <div class="sep"></div>
    <button data-act="import">导入到此数据集</button>`;
  document.body.appendChild(menu);
  const rect = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth || 178;
  menu.style.top = `${Math.min(rect.bottom + 4, window.innerHeight - menu.offsetHeight - 8)}px`;
  menu.style.left = `${Math.max(8, rect.right - mw)}px`;
  openRowMenu = menu;
  menu.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn || btn.disabled) return;
    const act = btn.dataset.act;
    closeRowMenu();
    if (act === 'qc') runDatasetQc(datasetId);
    else if (act === 'trained') markTrainedReady(datasetId);
    else if (act === 'import') openImportModal(dataset);
  });
}
document.addEventListener('click', (e) => {
  if (openRowMenu && !e.target.closest('.rowmenu') && !e.target.closest('[data-rowact]')) closeRowMenu();
});

/* ===========================================================================
   §3  NEW-BACKEND SURFACING — QC + trained-ready (live only)
   =========================================================================== */
// trained-ready returns a structured 409 ({detail:{message,reasons}}); apiWrite
// flattens that to "[object Object]". So we do a dedicated fetch here, reusing
// the preserved writeHeaders()/fetchWithTimeout, and read body.detail.reasons.
async function runDatasetQc(datasetId) {
  if (!state.live) { window.toast('QC 需要连接实时后端', true); return; }
  try {
    const report = await apiGet(datasetQcUrl(datasetId));
    const pct = (v) => v == null ? '—' : `${Math.round(Number(v) * 100)}%`;
    const ep = report.episodes || [];
    const cover = ep.length ? Math.min(...ep.map((r) => Number(r.coverage ?? 0))) : null;
    const agrees = ep.map((r) => r.agreement).filter((a) => a != null).map(Number);
    const agree = agrees.length ? Math.min(...agrees) : null;
    const verdict = report.passed ? '通过 ✓' : '未通过 ✕';
    // window.toast writes via textContent, so server text is safe — do not pre-escape (would show literal &lt;).
    window.toast(`QC ${report.dataset_id} · ${verdict}\n覆盖率 ${pct(cover)} · 一致性 ${pct(agree)} · 片段 ${report.episode_count}`, !report.passed);
  } catch (error) {
    window.toast(`QC 失败：${error.message}`, true);
  }
}

async function markTrainedReady(datasetId) {
  if (!state.live) { window.toast('标记可训练需要连接实时后端', true); return; }
  let response;
  try {
    response = await fetchWithTimeout(datasetTrainedReadyUrl(datasetId), { method: 'POST', headers: writeHeaders(), body: '{}' }, API_WRITE_TIMEOUT_MS);
  } catch (error) {
    window.toast(`标记失败：${error.message}`, true);
    return;
  }
  if (response.ok) {
    window.flashSave('已标记为可训练');
    await refreshState({ preserveLiveOnFailure: true });
    return;
  }
  let detail = null;
  try { detail = (await response.json()).detail; } catch { /* non-JSON body */ }
  if (response.status === 409 && detail && Array.isArray(detail.reasons)) {
    const reasons = detail.reasons.slice(0, 4).map((r) => '· ' + r).join('\n');
    // toast uses textContent — server reasons are safe as-is; escaping would render literal entities.
    window.toast(`QC 未通过，无法标记可训练：\n${reasons}`, true);
  } else if (response.status === 403) {
    window.toast(`无权标记可训练（需要 ml_engineer / admin / operator）`, true);
  } else {
    window.toast(`标记失败：${(detail && detail.message) || String(response.status)}`, true);
  }
}

/* ----------------------------- create / import modals -------------------- */
const MODALITY_OPTIONS = [
  ['vision_language_action', '视觉-语言-动作'],
  ['multimodal', '多模态'],
  ['vision', '视觉'],
  ['action', '动作'],
];
function modalitySelect(selected = 'vision_language_action') {
  return `<select class="sel" id="dataset-modality">${MODALITY_OPTIONS.map(([v, t]) => `<option value="${v}"${v === selected ? ' selected' : ''}>${t}</option>`).join('')}</select>`;
}

function openCreateDatasetModal() {
  openModal({
    title: '创建数据集',
    submitLabel: '创建数据集',
    submitAction: 'create-dataset',
    bodyHtml: `
      <div class="field"><label>名称</label><input class="input" id="dataset-name" value="warehouse-pick-v1"></div>
      <div class="field two"><div><label>模态</label>${modalitySelect()}</div><div><label>机器人类型</label><input class="input" id="dataset-robot" value="mobile_manipulator"></div></div>
      <div class="field"><label>存储 URI</label><input class="input" id="dataset-uri" value="file:///robot-runs/warehouse-pick-v1"></div>
      <p class="hint">片段 ID 与导入任务将根据名称自动生成</p>`,
    onSubmit: async () => {
      await runAction('create-dataset');
      if (!$('[aria-invalid="true"]', $('#modal-body'))) { closeModal(); window.flashSave('数据集已创建'); }
    },
  });
}

function openImportModal(dataset = {}) {
  openModal({
    title: '导入到数据集',
    submitLabel: '开始导入',
    submitAction: 'start-import',
    bodyHtml: `
      <div class="field"><label>目标数据集名称</label><input class="input" id="dataset-name" value="${escapeHtml(dataset.name || '')}"></div>
      <div class="field"><label>来源 / 存储 URI</label><input class="input" id="dataset-uri" placeholder="file:///abs/path/to/lerobot/root"></div>
      <p class="hint">使用真实 ingest（lerobot 格式）：请填写可被 ingest 解析的根目录路径；导入任务进入队列</p>`,
    onSubmit: async () => {
      await runAction('start-import');
      if (!$('[aria-invalid="true"]', $('#modal-body'))) { closeModal(); window.flashSave('导入任务已创建'); }
    },
  });
}

// Create-episode modal (Fix item 2): the runAction 'create-episode' case + the
// backend POST /episodes were already correct but had no UI; this wires the form.
// Input IDs MUST match runAction exactly: episode-dataset / episode-id /
// episode-cell / episode-frames (see runAction 'create-episode').
function openCreateEpisodeModal() {
  const datasets = state.data?.datasets || [];
  const datasetOptions = datasets.length
    ? datasets.map((dset, i) => `<option value="${escapeHtml(dset.name)}"${i === 0 ? ' selected' : ''}>${escapeHtml(dset.name)}</option>`).join('')
    : '<option value="" disabled selected>暂无数据集</option>';
  openModal({
    title: '登记片段',
    submitLabel: '登记片段',
    submitAction: 'create-episode',
    bodyHtml: `
      <div class="field"><label>数据集</label><select class="sel" id="episode-dataset">${datasetOptions}</select></div>
      <div class="field two"><div><label>片段 ID</label><input class="input" id="episode-id" value="episode-000043"></div>
        <div><label>机器人单元</label><input class="input" id="episode-cell" value="cell-a"></div></div>
      <div class="field"><label>帧数</label><input class="input num" id="episode-frames" type="text" inputmode="numeric" value="240"></div>
      <p class="hint">数据集需已存在；片段 ID 在所属数据集内唯一</p>`,
    onSubmit: async () => {
      await runAction('create-episode');
      if (!$('[aria-invalid="true"]', $('#modal-body'))) { closeModal(); window.flashSave('片段已登记'); }
    },
  });
}

/* ------------------------------- overview -------------------------------- */
function bar(label, value, pct, isTag) {
  const right = isTag ? value : `<b>${escapeHtml(String(value))}</b>`;
  const track = pct == null ? '' : `<div class="track-b"><i style="width:${Math.min(100, Math.max(0, pct))}%"></i></div>`;
  return `<div class="barrow"><div class="bl"><span>${escapeHtml(label)}</span>${right}</div>${track}</div>`;
}

function renderOverview() {
  const d = state.data, m = monitoringView(d);
  const annoPending = (d.annotation_tasks || []).filter((t) => ['review', 'rework', 'open'].includes(t.status)).length;
  const reviewQ = (d.annotation_tasks || []).filter((t) => t.status === 'review').length;
  const learnQ = (d.learning_queue || []).filter((t) => ['queued', 'open', 'running'].includes(t.status)).length;
  const running = m.running_jobs ?? (d.training_jobs || []).filter((j) => j.status === 'running').length;
  const fleet = d.system_settings?.active_robot_fleet || '—';

  const setText = (id, v) => { const n = $('#' + id); if (n) n.textContent = v; };
  setText('ov-fleet', fleet);
  setText('ov-running', String(running));
  setText('ov-alerts', String(state.degraded ? state.liveFailures.length : 0));
  setText('ov-health', state.degraded ? '部分降级' : (state.live ? '正常运行' : '离线演示'));

  const maxQ = Math.max(annoPending, reviewQ, learnQ, 1);
  $('#ov-queues').innerHTML = [
    bar('标注待办', annoPending, Math.round((annoPending / maxQ) * 100)),
    bar('复核队列', reviewQ, Math.round((reviewQ / maxQ) * 100)),
    bar('学习回流', learnQ, Math.round((learnQ / maxQ) * 100)),
  ].join('');

  const simPct = m.sim_success_rate != null ? Math.round(Number(m.sim_success_rate) * 100) : null;
  setText('ov-sim', simPct == null ? '—' : simPct + '%');
  const simHistory = (d.simulation_jobs || []).map((j) => j.status === 'succeeded' ? 1 : 0.5);
  $('#ov-spark').innerHTML = spark(simHistory.length >= 2 ? simHistory.concat(simPct == null ? [] : [simPct / 100]) : [0.5, simPct == null ? 0.5 : simPct / 100], 150, 46);

  const trainingJobs = (d.training_jobs || []).slice(0, 4);
  $('#ov-training').innerHTML = trainingJobs.length
    ? trainingJobs.map((j) => {
        const pct = j.status === 'succeeded' ? 100 : j.status === 'running' ? 60 : j.status === 'failed' ? 100 : 20;
        return `<div class="pl"><div class="pln"><b>${escapeHtml(j.name || j.id)}</b><span class="num">${escapeHtml(LABELS[j.status] || j.status || '')}</span></div><div class="track-b"><i style="width:${pct}%"></i></div></div>`;
      }).join('')
    : '<div class="empty-feed">暂无训练任务</div>';

  const feed = (d.audit_events || []).slice(-5).reverse();
  $('#ov-feed').innerHTML = feed.length
    ? feed.map((e) => `<div class="frow"><span class="fd"></span><div><b>${escapeHtml(e.actor || 'system')}</b> ${escapeHtml(e.action || '')} ${escapeHtml(e.resource || '')}</div><span class="ft">${escapeHtml(relTime(e.created_at))}</span></div>`).join('')
    : '<div class="empty-feed">暂无活动记录</div>';

  const deployments = (d.deployments || []).slice(0, 4);
  $('#ov-deploy').innerHTML = deployments.length
    ? deployments.map((dep) => bar(dep.target || dep.id, tag(dep.status).value, null, true)).join('')
    : '<div class="empty-feed">暂无部署</div>';
}

/* ===========================================================================
   §3b  GENERIC LIST MODULE  (training / models / simulation / deployment /
        learning / audit) — config-driven from MODULES[id], reads LIVE state.
   =========================================================================== */
// Build the static module shell ONCE (page-head + create btn + metrics +
// toolbar + table-card mount). Content is (re)rendered into the mounts on each
// renderActive() pass so resting state is always visible (no hide/reveal).
function ensureListShell(id) {
  const mod = MODULES[id];
  const module = $('#m-' + id);
  if (!module) return;
  if (module.dataset.listShell === '1') return;
  module.dataset.listShell = '1';
  const createBtn = mod.createAction
    ? `<button class="btn primary" id="${id}-create-btn"><span class="plus">+</span>${escapeHtml(mod.createLabel)}</button>`
    : '';
  module.innerHTML = `<div class="module-pad">
    <div class="page-head">
      <div><div class="eyebrow">${escapeHtml(mod.eyebrow)}</div><h2>${escapeHtml(mod.title)}</h2>
        <div class="sub">${escapeHtml(mod.sub)}</div></div>
      <div class="grow"></div>${createBtn}
    </div>
    <div class="metrics" id="${id}-metrics"></div>
    <div class="toolbar">
      <label class="search" style="width:240px"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.2-3.2"></path></svg><input id="${id}-filter" placeholder="过滤${escapeHtml(mod.title)}…" aria-label="过滤${escapeHtml(mod.title)}"></label>
      <div class="grow"></div>
      <span class="res" id="${id}-res">0 ${escapeHtml(mod.unit)}</span>
      <button class="btn sm ghost" data-action="refresh-monitoring" title="刷新"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 15-6.7L21 8"></path><path d="M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16"></path><path d="M3 21v-5h5"></path></svg></button>
    </div>
    <div class="table-card" id="${id}-table-card"></div>
  </div>`;
  const filter = $(`#${id}-filter`);
  if (filter) filter.addEventListener('input', () => { ts(mod.collection).filter = filter.value; renderListTable(id); });
  const createBtnEl = $(`#${id}-create-btn`);
  if (createBtnEl) createBtnEl.addEventListener('click', () => openListCreateModal(id));
}

function renderListModule(id) {
  const mod = MODULES[id];
  ensureListShell(id);
  renderMetrics(`${id}-metrics`, mod.metrics(state.data));
  renderListTable(id);
  const createBtn = $(`#${id}-create-btn`);
  if (createBtn && mod.createAction) {
    const reason = writeBlockReason(mod.createAction);
    createBtn.disabled = !state.ready || Boolean(reason);
    createBtn.title = reason || '';
  }
}

function renderListTable(id) {
  const mod = MODULES[id];
  const collection = mod.collection;
  const s = ts(collection);
  // Apply the descriptor's default sort once (audit defaults to newest-first).
  if (mod.defaultSort && !s._sortInit) { s.sortKey = mod.defaultSort.key; s.sortDir = mod.defaultSort.dir; }
  s._sortInit = true;
  const card = $(`#${id}-table-card`);
  if (!card) return;

  let rows = [...(state.data[collection] || [])];
  if (s.filter) {
    const q = s.filter.toLowerCase();
    rows = rows.filter((r) => (mod.searchText(r) || '').toLowerCase().includes(q));
  }
  if (s.sortKey) {
    rows.sort((a, b) => {
      let va; let vb;
      if (s.sortKey === 'updated') { va = Date.parse(a.updated_at || a.created_at || 0) || 0; vb = Date.parse(b.updated_at || b.created_at || 0) || 0; }
      else { va = (a[s.sortKey] ?? '').toString(); vb = (b[s.sortKey] ?? '').toString(); }
      return (va > vb ? 1 : va < vb ? -1 : 0) * s.sortDir;
    });
  }

  const colCount = mod.columns.length + 1; // + row-action column
  const sortCls = (key) => (s.sortKey === key ? ' sorted' : '');
  const headCells = mod.columns.map((c) => {
    const cls = `${c.num ? 'num' : ''}${c.sort ? sortCls(c.sort) : ''}`.trim();
    const sortAttr = c.sort ? ` data-sort="${escapeHtml(c.sort)}"` : '';
    const sortMark = c.sort ? ' <span class="sortc">↕</span>' : '';
    return `<th${sortAttr}${cls ? ` class="${cls}"` : ''}>${escapeHtml(c.label)}${sortMark}</th>`;
  }).join('');
  card.innerHTML = `<div class="table-scroll"><table class="ui-table" id="${id}-table">
      <thead><tr>${headCells}<th style="width:40px"></th></tr></thead>
      <tbody id="${id}-body"></tbody></table></div>
    <div class="pager"><span>第 ${rows.length ? 1 : 0}–${rows.length} 条 · 共 ${rows.length} 条</span>
      <div class="pg"><button disabled>‹</button><button class="on">1</button><button disabled>›</button></div></div>`;

  const body = $(`#${id}-body`);
  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="${colCount}" class="empty-cell">暂无记录 · ${mod.createAction ? '点击右上角创建' : '尚无事件'}</td></tr>`;
  } else {
    body.innerHTML = rows.map((r) => {
      const key = r.id || r.name || '';
      const cells = mod.columns.map((c) => {
        const out = c.render(r);
        const content = (out && out.trustedHtml) ? out.value : escapeHtml(out ?? '');
        const cls = `${c.num ? 'num' : ''} ${c.dim ? 'dim' : ''}`.trim();
        const style = c.strong ? ' style="font-weight:550"' : '';
        return `<td${cls ? ` class="${cls}"` : ''}${style} data-label="${escapeHtml(c.label)}">${content}</td>`;
      }).join('');
      const act = mod.readOnlyRows
        ? '<td></td>'
        : `<td><button class="rowact" data-rowact="${escapeHtml(key)}" title="更多操作" aria-label="更多操作">⋯</button></td>`;
      return `<tr data-id="${escapeHtml(key)}">${cells}${act}</tr>`;
    }).join('');
  }

  // sort + row-action wiring
  $$(`#${id}-table thead th[data-sort]`).forEach((th) => th.addEventListener('click', () => {
    const key = th.dataset.sort;
    if (s.sortKey === key) s.sortDir *= -1; else { s.sortKey = key; s.sortDir = 1; }
    renderListTable(id);
  }));
  if (!mod.readOnlyRows) {
    $$(`#${id}-body .rowact`).forEach((btn) => btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openListRowMenu(btn, id, btn.dataset.rowact);
    }));
  }

  const res = $(`#${id}-res`);
  if (res) res.textContent = `${(state.data[collection] || []).length} ${mod.unit}`;
}

/* row menu for list modules — exposes legal state-machine transitions / activate */
function openListRowMenu(anchor, id, itemKey) {
  closeRowMenu();
  const mod = MODULES[id];
  const item = (state.data[mod.collection] || []).find((r) => (r.id || r.name) === itemKey) || {};
  const buttons = [];

  if (mod.activate) {
    const reason = writeBlockReason(mod.rbacAction);
    const disabled = item.active || Boolean(reason);
    const title = item.active ? '已是当前激活版本' : (reason || '');
    buttons.push(`<button data-act="activate" ${disabled ? `disabled title="${escapeHtml(title)}"` : ''}>设为当前激活</button>`);
  }
  if (mod.transitions) {
    const rbac = mod.transitionRbacAction || mod.rbacAction;
    const reason = writeBlockReason(rbac);
    const next = JOB_TRANSITIONS[item.status || 'queued'] || [];
    next.forEach((status) => {
      buttons.push(`<button data-act="to:${escapeHtml(status)}" ${reason ? `disabled title="${escapeHtml(reason)}"` : ''}>转为「${escapeHtml(LABELS[status] || status)}」</button>`);
    });
    if (!next.length) buttons.push('<button disabled>已是终态</button>');
  }
  if (!buttons.length) return;

  const menu = document.createElement('div');
  menu.className = 'rowmenu';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = buttons.join('');
  document.body.appendChild(menu);
  const rect = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth || 178;
  menu.style.top = `${Math.min(rect.bottom + 4, window.innerHeight - menu.offsetHeight - 8)}px`;
  menu.style.left = `${Math.max(8, rect.right - mw)}px`;
  openRowMenu = menu;
  menu.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn || btn.disabled) return;
    const act = btn.dataset.act;
    closeRowMenu();
    if (act === 'activate') activateModelRow(itemKey);
    else if (act.startsWith('to:')) transitionJob(mod.collection, itemKey, act.slice(3), mod.transitionRbacAction || mod.rbacAction);
  });
}

/* ---- live-only state-machine writes (reuse preserved write machinery) ---- */
// These carry per-ROW params (id + target status) that no fixed form holds, so
// they cannot route through runAction(action); like Stage 1's QC/trained-ready
// they reuse the preserved apiWrite/commitLiveWrite/writeHeaders and are live-
// only (offline state-machine semantics are out of scope — see build doc).
async function transitionJob(collection, itemId, status, rbacAction) {
  if (!state.live) {
    // Offline branch (Fix item 4): advance the in-memory item through the SAME
    // client JOB_TRANSITIONS map the row menu was built from, so an offline-created
    // job can move queued->running->succeeded. Backend 409 is irrelevant offline.
    const item = (state.data[collection] || []).find((r) => (r.id || r.name) === itemId);
    if (!item) { window.toast('未找到记录', true); return; }
    const allowed = JOB_TRANSITIONS[item.status || 'queued'] || [];
    if (!allowed.includes(status)) { window.toast(`非法状态流转：${LABELS[item.status] || item.status || '排队中'} → ${LABELS[status] || status}`, true); return; }
    item.status = status;
    item.updated_at = new Date().toISOString();
    appendLocalAudit(`${collection}.status`, itemId, status);
    persistDemoState();
    renderAll();
    window.flashSave(`已转为「${LABELS[status] || status}」`);
    return;
  }
  const reason = writeBlockReason(rbacAction);
  if (reason) { window.toast(reason, true); return; }
  const base = COLLECTION_API[collection];
  if (!base) return;
  try {
    await commitLiveWrite(() => apiWrite(`${base}/${encodeURIComponent(itemId)}/status`, { status }, 'PATCH'));
    window.flashSave(`已转为「${LABELS[status] || status}」`);
  } catch (error) {
    window.toast(`状态流转失败：${error.message}`, true);
  }
}

async function activateModelRow(modelId) {
  if (!state.live) {
    // Offline branch (Fix item 5): mirror the backend's single-active invariant —
    // set active=true on the target and active=false on all others, then persist.
    const target = (state.data.models || []).find((m) => (m.id || m.name) === modelId);
    if (!target) { window.toast('未找到模型', true); return; }
    state.data.models.forEach((m) => { m.active = (m.id || m.name) === modelId; });
    appendLocalAudit('model.activate', modelId, target.version || '');
    persistDemoState();
    renderAll();
    window.flashSave('已激活为当前版本');
    return;
  }
  const reason = writeBlockReason('activate-model');
  if (reason) { window.toast(reason, true); return; }
  try {
    await commitLiveWrite(() => apiWrite(`${API.models}/${encodeURIComponent(modelId)}/activate`, {}, 'POST'));
    window.flashSave('已激活为当前版本');
  } catch (error) {
    window.toast(`激活失败：${error.message}`, true);
  }
}

/* create modal for list modules → existing runAction(createAction) */
function openListCreateModal(id) {
  const mod = MODULES[id];
  openModal({
    title: mod.createLabel,
    submitLabel: mod.createLabel,
    submitAction: mod.createAction,
    bodyHtml: mod.createFields(),
    onSubmit: async () => {
      await runAction(mod.createAction);
      if (!$('[aria-invalid="true"]', $('#modal-body'))) { closeModal(); window.flashSave(`${mod.createLabel.replace(/^创建|^登记并激活|^加入|^写入/, '')}已提交`); }
    },
  });
}

/* ===========================================================================
   §3c  MONITORING + SYSTEM  (bespoke modules)
   =========================================================================== */
function ensureMonitoringShell() {
  const module = $('#m-monitoring');
  if (!module || module.dataset.monShell === '1') return;
  module.dataset.monShell = '1';
  module.innerHTML = `<div class="module-pad">
    <div class="page-head">
      <div><div class="eyebrow">可视化监控看板</div><h2>实时指标墙</h2>
        <div class="sub">MonitoringOverview 指标 · 仿真成功率与 QC 摘要</div></div>
      <div class="grow"></div>
      <button class="btn sm ghost" data-action="refresh-monitoring" title="刷新"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 15-6.7L21 8"></path><path d="M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16"></path><path d="M3 21v-5h5"></path></svg> 刷新</button>
    </div>
    <div class="mon-board" id="monitoring-board"></div>
    <div class="table-card" id="monitoring-list" hidden></div>
    <div class="qcgrid" id="monitoring-qc"></div>
  </div>`;
}

function renderMonitoringModule() {
  ensureMonitoringShell();
  renderMonitoring(monitoringView(state.data));
  renderQcSummary();
}

// QC summary gauge: a single dataset-coverage readout derived from live state.
// Datasets carry trained_ready (the QC gate result), so summarise the share of
// datasets that have passed the gate as the "QC 通过率" card.
function renderQcSummary() {
  const mount = $('#monitoring-qc');
  if (!mount) return;
  const datasets = state.data.datasets || [];
  const ready = datasets.filter((d) => d.trained_ready).length;
  const total = datasets.length;
  const pct = total ? Math.round((ready / total) * 100) : 0;
  mount.innerHTML = `<div class="card"><div class="card-h">QC 可训练就绪</div>
    <div class="gauge"><span>${spark([0.2, total ? ready / total : 0.2], 150, 46)}</span>
      <div class="gv num">${total ? `${ready}/${total}` : '—'}</div>
      <div class="gl">已通过 QC 门禁的数据集 · ${pct}%</div></div></div>`;
}

function ensureSystemShell() {
  const module = $('#m-system');
  if (!module || module.dataset.sysShell === '1') return;
  module.dataset.sysShell = '1';
  module.innerHTML = `<div class="module-pad">
    <div class="page-head">
      <div><div class="eyebrow">系统管理</div><h2>治理与保留策略</h2>
        <div class="sub">离线兜底、保留策略与边缘审批 · 仅管理员可写</div></div>
      <div class="grow"></div>
      <button class="btn-danger btn danger" data-action="reset-demo" title="重置演示数据">重置演示数据</button>
    </div>
    <div class="syswrap">
      <div class="card hov"><div class="card-h">平台设置</div>
        <div class="field two">
          <div><label>保留天数</label><input class="input num" id="settings-retention" type="text" inputmode="numeric"></div>
          <div><label>机器人集群</label><input class="input" id="settings-fleet"></div>
        </div>
        <div class="field"><label>离线兜底模式</label>
          <select class="sel" id="settings-offline"><option value="true">开启</option><option value="false">关闭</option></select></div>
        <div class="field"><label>边缘部署需审批</label>
          <select class="sel" id="settings-approval"><option value="true">需要审批</option><option value="false">无需审批</option></select></div>
        <div class="login-row"><button class="btn primary" id="settings-save-btn" data-action="save-settings">保存设置</button></div>
      </div>
      <div class="card"><div class="card-h">运行模式</div>
        <div class="bars" id="system-info"></div></div>
    </div>
  </div>`;
}

function renderSystemModule() {
  ensureSystemShell();
  const s = state.data.system_settings || {};
  const set = (id, v) => { const n = $('#' + id); if (n && document.activeElement !== n) n.value = v; };
  set('settings-retention', String(s.retention_days ?? 30));
  set('settings-fleet', s.active_robot_fleet ?? '');
  const sel = (id, v) => { const n = $('#' + id); if (n && document.activeElement !== n) n.value = String(v); };
  sel('settings-offline', s.offline_mode === false ? 'false' : 'true');
  sel('settings-approval', s.approval_required_for_edge === false ? 'false' : 'true');

  const info = $('#system-info');
  if (info) {
    info.innerHTML = [
      bar('数据来源', state.live ? 'API 实时' : '离线演示', null, false),
      bar('保留天数', `${s.retention_days ?? 30} 天`, null, false),
      bar('离线兜底', s.offline_mode === false ? '关闭' : '开启', null, false),
      bar('边缘审批', s.approval_required_for_edge === false ? '无需审批' : '需要审批', null, false),
    ].join('');
  }
  const saveBtn = $('#settings-save-btn');
  if (saveBtn) {
    const reason = writeBlockReason('save-settings');
    saveBtn.disabled = !state.ready || Boolean(reason);
    saveBtn.title = reason || '';
  }
}

/* ---------------------------- global search ----------------------------- */
const SEARCH_LIMIT = 9;
const SEARCH_MODULE_KEYWORDS = {
  overview: '总览 看板 首页 健康 队列 活动 dashboard',
  data: '数据 数据集 片段 导入 QC 可训练 多模态 dataset episode import',
  annotation: '标注 复核 返工 轨迹 分段 语言对齐 annotation review',
  training: '训练 微调 LoRA QLoRA 蒸馏 超参数 training job',
  models: '模型 版本 仓库 激活 发布 model registry',
  simulation: '仿真 虚实转换 Sim2Real Isaac MuJoCo Gazebo simulation',
  deployment: '部署 边缘 Jetson NUC 灰度 deployment edge',
  learning: '学习 回流 困难样本 在线微调 联邦 learning queue',
  monitoring: '监控 指标 状态 告警 性能 monitoring metrics',
  audit: '审计 日志 操作 追踪 audit log',
  system: '系统 设置 权限 保留 离线 审批 system settings',
};

let globalSearchOpen = false;
let globalSearchActiveIndex = 0;
let globalSearchResults = [];

function searchText(...parts) {
  return parts
    .flat()
    .filter((part) => part !== undefined && part !== null)
    .map((part) => String(part))
    .join(' ')
    .toLowerCase();
}

function normalizeSearchQuery(query) {
  return String(query || '').trim().toLowerCase();
}

function addSearchItem(items, item) {
  const tokens = searchText(item.title, item.subtitle, item.meta, item.keywords, item.id, item.kind);
  items.push({ ...item, tokens, priority: item.priority ?? 20 });
}

function searchRecordTitle(moduleId, row) {
  if (moduleId === 'training') return row.name || row.id || '训练任务';
  if (moduleId === 'models') return `${row.name || row.id || '模型'}${row.version ? ` · ${row.version}` : ''}`;
  if (moduleId === 'simulation') return row.scenario || row.id || '仿真任务';
  if (moduleId === 'deployment') return row.target || row.id || '部署任务';
  if (moduleId === 'learning') return row.episode_id || row.id || '回流样本';
  if (moduleId === 'audit') return row.action || row.id || '审计事件';
  return row.name || row.id || META[moduleId]?.[0] || '记录';
}

function searchRecordSubtitle(moduleId, row) {
  if (moduleId === 'training') return `${LABELS[row.status] || row.status || '排队中'} · ${row.dataset_id || '未绑定数据集'} · ${row.base_model || ''}`;
  if (moduleId === 'models') return `${row.active ? '当前激活' : '已登记'} · ${row.artifact_uri || '无产物 URI'}`;
  if (moduleId === 'simulation') return `${LABELS[row.status] || row.status || '排队中'} · ${row.simulator || '模拟器'} · ${row.model_id || '未绑定模型'}`;
  if (moduleId === 'deployment') return `${LABELS[row.status] || row.status || '排队中'} · ${row.environment || '环境'} · ${row.model_id || '未绑定模型'}`;
  if (moduleId === 'learning') return `${LABELS[row.status] || row.status || '排队中'} · ${LABELS[row.priority] || row.priority || '普通'} · ${row.reason || '未填写原因'}`;
  if (moduleId === 'audit') return `${row.actor || 'system'} · ${row.resource || '资源'} · ${relTime(row.created_at)}`;
  return '';
}

function searchRecordFilterValue(moduleId, row) {
  if (moduleId === 'training') return row.name || row.id || row.dataset_id || '';
  if (moduleId === 'models') return row.name || row.version || row.id || '';
  if (moduleId === 'simulation') return row.scenario || row.model_id || row.id || '';
  if (moduleId === 'deployment') return row.target || row.model_id || row.id || '';
  if (moduleId === 'learning') return row.episode_id || row.reason || row.id || '';
  if (moduleId === 'audit') return row.action || row.resource || row.actor || row.id || '';
  return row.name || row.id || '';
}

function buildGlobalSearchIndex() {
  const items = [];
  MODULE_IDS.forEach((moduleId, index) => {
    addSearchItem(items, {
      id: `module:${moduleId}`,
      kind: '模块',
      title: META[moduleId][0],
      subtitle: META[moduleId][1],
      module: moduleId,
      keywords: SEARCH_MODULE_KEYWORDS[moduleId],
      priority: 100 - index,
    });
  });
  if (!state.data) return items;

  (state.data.datasets || []).forEach((dataset) => {
    const title = dataset.name || dataset.id || '未命名数据集';
    addSearchItem(items, {
      id: `dataset:${dataset.id || title}`,
      kind: '数据集',
      title,
      subtitle: `${LABELS[dataset.modality] || dataset.modality || '数据集'} · ${dataset.robot_type || '未知机器人'} · ${dataset.episode_count ?? 0} 片段`,
      meta: dataset.storage_uri || '',
      module: 'data',
      filterCollection: 'datasets',
      filterValue: title,
      keywords: `${dataset.id || ''} ${dataset.trained_ready ? '可训练 QC' : ''}`,
      priority: 82,
    });
  });

  (state.data.episodes || []).forEach((episode) => {
    const title = episode.episode_id || episode.id || '未命名片段';
    const datasetId = episode.dataset_id || episode.dataset_name || episode.dataset || '';
    addSearchItem(items, {
      id: `episode:${episode.id || title}`,
      kind: '片段',
      title,
      subtitle: `${datasetId || '未绑定数据集'} · ${episode.robot_cell || episode.robot_type || '机器人单元'} · ${episode.frame_count ?? 0} 帧`,
      module: 'data',
      filterCollection: 'datasets',
      filterValue: datasetId,
      keywords: `${episode.id || ''} ${datasetId}`,
      priority: 78,
    });
  });

  (state.data.imports || []).forEach((job) => {
    const title = job.name || job.id || '导入任务';
    const datasetId = job.dataset_id || job.dataset_name || '';
    addSearchItem(items, {
      id: `import:${job.id || title}`,
      kind: '导入任务',
      title,
      subtitle: `${LABELS[job.status] || job.status || '排队中'} · ${datasetId || '未绑定数据集'}`,
      meta: job.source_uri || job.storage_uri || '',
      module: 'data',
      filterCollection: 'datasets',
      filterValue: datasetId,
      keywords: job.id || '',
      priority: 70,
    });
  });

  (state.data.annotation_tasks || []).forEach((task) => {
    const title = task.episode_id || task.id || '标注任务';
    addSearchItem(items, {
      id: `annotation:${task.id || title}`,
      kind: '标注任务',
      title,
      subtitle: `${LABELS[task.status] || task.status || '待处理'} · ${task.assignee || '未分配'} · ${task.dataset_id || '未绑定数据集'}`,
      module: 'annotation',
      datasetId: task.dataset_id || '',
      episodeId: task.episode_id || '',
      keywords: `${task.id || ''} ${task.task_type || ''}`,
      priority: 76,
    });
  });

  LIST_MODULE_IDS.forEach((moduleId) => {
    const mod = MODULES[moduleId];
    (state.data[mod.collection] || []).forEach((row) => {
      const title = searchRecordTitle(moduleId, row);
      addSearchItem(items, {
        id: `${moduleId}:${row.id || title}`,
        kind: META[moduleId][0],
        title,
        subtitle: searchRecordSubtitle(moduleId, row),
        module: moduleId,
        filterCollection: mod.collection,
        filterValue: searchRecordFilterValue(moduleId, row),
        keywords: mod.searchText ? mod.searchText(row) : '',
        priority: moduleId === activeModule ? 74 : 66,
      });
    });
  });

  Object.entries(monitoringView(state.data) || {}).forEach(([key, rawValue]) => {
    addSearchItem(items, {
      id: `monitoring:${key}`,
      kind: '监控指标',
      title: LABELS[key] || key,
      subtitle: `当前值 · ${rawValue ?? '—'}`,
      module: 'monitoring',
      keywords: key,
      priority: 58,
    });
  });

  const settings = state.data.system_settings || {};
  [
    ['retention_days', '保留天数', `${settings.retention_days ?? 30} 天`],
    ['active_robot_fleet', '机器人集群', settings.active_robot_fleet || '未设置'],
    ['offline_mode', '离线兜底模式', settings.offline_mode === false ? '关闭' : '开启'],
    ['approval_required_for_edge', '边缘部署审批', settings.approval_required_for_edge === false ? '无需审批' : '需要审批'],
  ].forEach(([key, title, valueText]) => {
    addSearchItem(items, {
      id: `system:${key}`,
      kind: '系统设置',
      title,
      subtitle: valueText,
      module: 'system',
      keywords: key,
      priority: 54,
    });
  });

  return items;
}

function scoreGlobalSearchResult(item, query) {
  if (!query) return item.priority;
  const title = searchText(item.title);
  if (title === query) return 240 + item.priority;
  if (title.startsWith(query)) return 190 + item.priority;
  if (item.tokens.includes(query)) return 110 + item.priority;
  const terms = query.split(/\s+/).filter(Boolean);
  if (terms.length && terms.every((term) => item.tokens.includes(term))) return 85 + item.priority;
  return 0;
}

function rankedGlobalSearchResults(query) {
  const normalized = normalizeSearchQuery(query);
  return buildGlobalSearchIndex()
    .map((item) => ({ ...item, score: scoreGlobalSearchResult(item, normalized) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => (b.score - a.score) || (b.priority - a.priority) || a.title.localeCompare(b.title, 'zh-CN'))
    .slice(0, SEARCH_LIMIT);
}

function highlightSearchHit(text, query) {
  const raw = String(text ?? '');
  const normalized = normalizeSearchQuery(query);
  const needle = normalized.split(/\s+/).find((part) => part && raw.toLowerCase().includes(part)) || normalized;
  if (!needle) return escapeHtml(raw);
  const index = raw.toLowerCase().indexOf(needle);
  if (index < 0) return escapeHtml(raw);
  return `${escapeHtml(raw.slice(0, index))}<mark class="search-mark">${escapeHtml(raw.slice(index, index + needle.length))}</mark>${escapeHtml(raw.slice(index + needle.length))}`;
}

function positionGlobalSearchPanel() {
  const panel = $('#search-panel');
  const input = $('#globalsearch');
  const anchor = input?.closest('.t-search') || input;
  if (!panel || !anchor) return;
  const rect = anchor.getBoundingClientRect();
  const width = Math.min(Math.max(rect.width, 420), window.innerWidth - 24);
  const left = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - width - 12));
  panel.style.width = `${width}px`;
  panel.style.left = `${left}px`;
  panel.style.top = `${Math.min(rect.bottom + 8, window.innerHeight - 80)}px`;
}

function setGlobalSearchActive(index) {
  if (!globalSearchResults.length) {
    globalSearchActiveIndex = 0;
    $('#globalsearch')?.removeAttribute('aria-activedescendant');
    return;
  }
  globalSearchActiveIndex = (index + globalSearchResults.length) % globalSearchResults.length;
  $$('#search-panel .search-result').forEach((button, buttonIndex) => {
    const active = buttonIndex === globalSearchActiveIndex;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
    if (active) {
      $('#globalsearch')?.setAttribute('aria-activedescendant', button.id);
      button.scrollIntoView({ block: 'nearest' });
    }
  });
}

function renderGlobalSearch(query = '') {
  const panel = $('#search-panel');
  const input = $('#globalsearch');
  if (!panel || !input) return;
  globalSearchResults = rankedGlobalSearchResults(query);
  const normalized = normalizeSearchQuery(query);
  const hint = normalized
    ? `<span>${globalSearchResults.length ? `找到 ${globalSearchResults.length} 个结果` : '没有匹配结果'}</span>`
    : '<span>输入关键词，或直接选择常用模块</span>';
  if (!globalSearchResults.length) {
    panel.innerHTML = `<div class="search-panel__hint">${hint}<span><kbd>Esc</kbd> 关闭</span></div><div class="search-empty">未找到匹配结果</div>`;
    input.removeAttribute('aria-activedescendant');
    return;
  }
  panel.innerHTML = `<div class="search-panel__hint">${hint}<span><kbd>↑</kbd><kbd>↓</kbd> 选择 · <kbd>Enter</kbd> 跳转</span></div>`
    + globalSearchResults.map((item, index) => `
      <button type="button" class="search-result${index === globalSearchActiveIndex ? ' active' : ''}" id="search-result-${index}" role="option" aria-selected="${index === globalSearchActiveIndex}" data-search-index="${index}">
        <span class="search-result__title">${highlightSearchHit(item.title, query)}</span>
        <span class="search-result__kind">${escapeHtml(item.kind)}</span>
        <span class="search-result__meta">${highlightSearchHit(item.subtitle || item.meta || META[item.module]?.[1] || '', query)}</span>
      </button>`).join('');
  setGlobalSearchActive(Math.min(globalSearchActiveIndex, globalSearchResults.length - 1));
}

function openGlobalSearch() {
  const panel = $('#search-panel');
  const input = $('#globalsearch');
  if (!panel || !input) return;
  globalSearchOpen = true;
  panel.hidden = false;
  input.setAttribute('aria-expanded', 'true');
  positionGlobalSearchPanel();
  renderGlobalSearch(input.value);
}

function closeGlobalSearch({ clear = false } = {}) {
  const panel = $('#search-panel');
  const input = $('#globalsearch');
  globalSearchOpen = false;
  if (panel) panel.hidden = true;
  if (input) {
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    if (clear) input.value = '';
  }
  globalSearchActiveIndex = 0;
  globalSearchResults = [];
}

function syncSearchTargetFilter(result) {
  if (!result?.filterCollection) return;
  const filterValue = result.filterValue || result.title || '';
  ts(result.filterCollection).filter = filterValue;
  const inputId = result.module === 'data' ? 'data-filter' : `${result.module}-filter`;
  const filterInput = $('#' + inputId);
  if (filterInput) filterInput.value = filterValue;
}

function applyAnnotationSearchTarget(result) {
  if (result?.module !== 'annotation') return;
  const datasetInput = $('#annotation-dataset');
  const episodeInput = $('#annotation-episode');
  if (datasetInput && result.datasetId) datasetInput.value = result.datasetId;
  if (episodeInput && result.episodeId) episodeInput.value = result.episodeId;
  if (window.annoSync) window.annoSync();
}

function selectGlobalSearchResult(resultOrIndex = globalSearchActiveIndex) {
  const result = typeof resultOrIndex === 'number' ? globalSearchResults[resultOrIndex] : resultOrIndex;
  if (!result) return;
  closeRowMenu();
  syncSearchTargetFilter(result);
  closeGlobalSearch({ clear: true });
  go(result.module || 'overview');
  syncSearchTargetFilter(result);
  applyAnnotationSearchTarget(result);
  window.toast(`已跳转：${META[result.module]?.[0] || '模块'} · ${result.title}`);
}

function setupGlobalSearch() {
  const input = $('#globalsearch');
  const panel = $('#search-panel');
  if (!input || !panel) return;
  input.addEventListener('focus', openGlobalSearch);
  input.addEventListener('input', () => {
    globalSearchActiveIndex = 0;
    openGlobalSearch();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!globalSearchOpen) openGlobalSearch();
      setGlobalSearchActive(globalSearchActiveIndex + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!globalSearchOpen) openGlobalSearch();
      setGlobalSearchActive(globalSearchActiveIndex - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      selectGlobalSearchResult(globalSearchActiveIndex);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeGlobalSearch({ clear: Boolean(input.value) });
    }
  });
  panel.addEventListener('click', (e) => {
    const button = e.target.closest('[data-search-index]');
    if (!button) return;
    selectGlobalSearchResult(Number(button.dataset.searchIndex));
  });
  document.addEventListener('click', (e) => {
    if (!globalSearchOpen) return;
    if (e.target.closest('.t-search') || e.target.closest('#search-panel')) return;
    closeGlobalSearch();
  });
  window.addEventListener('resize', () => { if (globalSearchOpen) positionGlobalSearchPanel(); });
  window.addEventListener('scroll', () => { if (globalSearchOpen) positionGlobalSearchPanel(); }, true);
}

/* ---------------------- render dispatch (the seam) ----------------------- */
function renderActive() {
  if (!state.data) return;
  syncRailBadges();
  if (activeModule === 'overview') { renderOverview(); }
  else if (activeModule === 'data') {
    renderMetrics('data-metrics', dataMetrics());
    const res = $('#data-res'); if (res) res.textContent = `${(state.data.datasets || []).length} ${MODULES.data.unit}`;
    renderDataTable();
    const createBtn = $('#data-create-btn');
    if (createBtn) {
      const reason = writeBlockReason('create-dataset');
      createBtn.disabled = !state.ready || Boolean(reason);
      createBtn.title = reason || '';
    }
    const createEpisodeBtn = $('#data-create-episode-btn');
    if (createEpisodeBtn) {
      const reason = writeBlockReason('create-episode');
      createEpisodeBtn.disabled = !state.ready || Boolean(reason);
      createEpisodeBtn.title = reason || '';
    }
  } else if (activeModule === 'annotation') {
    // Annotation keeps its full static markup from index.html (the live
    // episode-viewer engine is its own concern). Do NOT overwrite its
    // innerHTML — that would drop the #annotation-* inputs + #b-pass that
    // save-annotation reads. Re-render ONLY the live queue (#q-list) when fresh
    // state.data lands, mirroring the annoOnShow hook the router already calls.
    if (window.annoSync) window.annoSync();
  } else if (LIST_MODULE_IDS.includes(activeModule)) {
    renderListModule(activeModule);
  } else if (activeModule === 'monitoring') {
    renderMonitoringModule();
  } else if (activeModule === 'system') {
    renderSystemModule();
  }
}

/* renderAll is the integration seam: the data layer calls it after every load/
   write. Keep the name + the trailing syncWriteControls()/updateModeBanner(). */
function renderAll() {
  if (!state.data) return;
  renderActive();
  syncWriteControls();
  updateModeBanner();
  if (globalSearchOpen) renderGlobalSearch($('#globalsearch')?.value || '');
}

/* ===========================================================================
   §4  INIT
   =========================================================================== */
function bindShell() {
  buildRail();
  restoreRail();
  $('#rail').addEventListener('click', (e) => {
    if (e.target.closest('#rail-toggle')) { toggleRail(); return; }
    const item = e.target.closest('.rail-item');
    if (item) go(item.dataset.go);
  });
  // rail keyboard navigation (tablist semantics)
  $('#rail').addEventListener('keydown', (e) => {
    const items = $$('.rail-item');
    const idx = items.indexOf(document.activeElement);
    if (idx < 0) return;
    let next = idx;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (idx + 1) % items.length;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = (idx - 1 + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    else return;
    e.preventDefault();
    items[next].focus();
    go(items[next].dataset.go);
  });

  // deep-link cross-module navigation
  $('#content').addEventListener('click', (e) => {
    const link = e.target.closest('[data-go]');
    if (link && !link.classList.contains('rail-item')) { e.preventDefault(); go(link.dataset.go); }
  });

  // delegated [data-action] -> runAction (modules/rows injected later survive this)
  document.body.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (btn && !btn.disabled) runAction(btn.dataset.action);
  });

  // create-dataset opener
  $('#data-create-btn').addEventListener('click', openCreateDatasetModal);
  // create-episode opener (Fix item 2)
  const createEpisodeBtn = $('#data-create-episode-btn');
  if (createEpisodeBtn) createEpisodeBtn.addEventListener('click', openCreateEpisodeModal);

  // modal controls
  $('#modal-x').addEventListener('click', closeModal);
  $('#modal-cancel').addEventListener('click', closeModal);
  $('#backdrop').addEventListener('click', (e) => { if (e.target.id === 'backdrop') closeModal(); });
  $('#modal-submit').addEventListener('click', () => { if (modalSubmitHandler) modalSubmitHandler(); });

  // data filter
  const filter = $('#data-filter');
  if (filter) filter.addEventListener('input', () => { ts('datasets').filter = filter.value; renderDataTable(); });

  setupGlobalSearch();
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      const input = $('#globalsearch');
      if (input) {
        input.focus();
        input.select();
        openGlobalSearch();
      }
    }
    if (e.key === 'Escape') { closeRowMenu(); if ($('#backdrop').classList.contains('show')) closeModal(); }
  });
  window.addEventListener('hashchange', () => {
    const id = (location.hash || '').slice(1);
    if (MODULE_IDS.includes(id) && id !== activeModule) go(id, { updateHash: false });
  });
}

function init() {
  bindShell();
  setupLogin();
  syncWriteControls();
  const start = (location.hash || '').slice(1);
  go(MODULE_IDS.includes(start) ? start : 'overview', { updateHash: false });
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  refreshState();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
