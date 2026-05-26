# Xingju CRM Routes, Design, and Backend Wiring

This document is the source of truth for the current Xingju CRM frontend structure, redesign direction, backend availability, and the rules that prevent dead buttons or miswired controls.

Last audit: 2026-05-22

## 1. Product and Design Direction

The CRM should feel like an AI operating console for annotation operations, not a marketing dashboard. The first screen should prioritize work that needs attention, queue health, model assistance, quality risk, and expert routing.

Design references:

| Asset | Value |
|---|---|
| Figma file | Xingju CRM AI Redesign Screens |
| Figma URL | https://www.figma.com/design/60lx9ddQ1QQW4kpzLCUmPb |
| Screen 01 | AI Command Center Dashboard |
| Screen 02 | Copilot and Expert Routing |
| Screen 03 | AI Annotation Studio |

Screen intent:

| Area | Direction |
|---|---|
| AI command center | Summarize workload, risk, model acceptance, expert bottlenecks, and next best actions. |
| Annotation studio | Make annotation work feel operational: task queue, image/canvas, AI suggestions, label metadata, submit flow. |
| Expert routing | Match projects/tasks to qualified experts, show availability and certification fit. |
| Model ops | Manage model list, pre-annotation settings, active-learning queues, and acceptance rates. |
| Analytics | Convert charts into decision views: quality, throughput, demand matching, and performance trends. |

## 2. Current Audit Snapshot

The current app is a static single-page CRM in `index.html`.

| Check | Result |
|---|---:|
| Sidebar routes | 13 |
| Matched `*-section` panels | 13 |
| Orphan route/section pairs | 0 |
| Tabs | 34 |
| Matched `*-tab` panels | 34 |
| Duplicate HTML ids | 0 |
| Buttons | 239 |
| Disabled buttons | 2 |
| Source `data-action` attributes | 8 |
| Runtime action buttons | 202 |
| Runtime enabled business buttons missing action | 0 |
| Empty hash footer links | 0 |
| Frontend API calls | 0 |

Interpretation:

- Route navigation, hash sync, theme toggle, tab switching, action drawer, footer actions, form draft feedback, and runtime prototype action coverage are wired.
- Most business buttons are still visual-only prototype controls, but they now produce visible feedback instead of silently doing nothing.
- Dashboard priority actions focus on real operational work: risk review, reviewer assignment, and active project queue access.
- Projects has route-specific UI action identities for create, filter, detail, edit, delete, and pagination.
- Backend exists, but the frontend is not currently connected to it.
- Production readiness requires an action registry before enabling CRM business controls.

## 3. Route Map

Sidebar route order should be reviewed during the redesign. The current order is preserved below so later work can intentionally change it instead of accidentally breaking it.

| Priority | Route hash | Visible label | Section id | Current status | Intended screen purpose |
|---:|---|---|---|---|---|
| 1 | `#dashboard` | 控制台 | `dashboard-section` | Wired route | AI command center, operations summary, next best actions. |
| 2 | `#annotation` | 标注工作台 | `annotation-section` | Wired route | Main annotation studio and task execution workspace. |
| 3 | `#projects` | 项目管理 | `projects-section` | Wired route | Project list, project lifecycle, project-level actions. |
| 4 | `#experts` | 专家平台 | `experts-section` | Wired route | Expert directory, skill ratings, certifications, training. |
| 5 | `#marketplace` | 需求市场 | `marketplace-section` | Wired route | External/internal demand marketplace and applications. |
| 6 | `#analytics` | 统计大屏 | `analytics-section` | Wired route | Cross-platform analytics and performance dashboards. |
| 7 | `#team` | 团队协作 | `team-section` | Wired route | Team members, permissions, collaboration and activity. |
| 8 | `#models` | 模型管理 | `models-section` | Wired route | Model inventory, pre-annotation, active learning. |
| 9 | `#settings` | 系统设置 | `settings-section` | Wired route | User/system preferences, security, notifications. |
| 10 | `#data-tasks` | 数据任务管理 | `data-tasks-section` | Wired route | Task overview, task assignment, task statistics. |
| 11 | `#batch-management` | 批次管理 | `batch-management-section` | Wired route | Batch list, import/export, batch stats. |
| 12 | `#project-stats` | 统计分析 | `project-stats-section` | Wired route | Project/team/member analytics. |
| 13 | `#project-settings` | 项目设置 | `project-settings-section` | Wired route | Project configuration, labels, tools, AI tools, members. |

Recommended future navigation grouping:

| Group | Routes |
|---|---|
| Operate | `dashboard`, `annotation`, `data-tasks`, `batch-management` |
| Manage | `projects`, `team`, `experts`, `marketplace` |
| Intelligence | `models`, `analytics`, `project-stats` |
| Configure | `project-settings`, `settings` |

## 4. Tab Map

Every tab listed here currently has a matching tab-content panel.

| Section | Tab key | Visible label | Content id | Current status |
|---|---|---|---|---|
| `models` | `model-list` | 模型列表 | `model-list-tab` | Wired tab |
| `models` | `pre-annotation` | 预标注配置 | `pre-annotation-tab` | Wired tab |
| `models` | `active-learning` | 主动学习 | `active-learning-tab` | Wired tab |
| `experts` | `expert-list` | 专家列表 | `expert-list-tab` | Wired tab |
| `experts` | `skill-rating` | 技能评级 | `skill-rating-tab` | Wired tab |
| `experts` | `certification` | 认证体系 | `certification-tab` | Wired tab |
| `experts` | `training-records` | 培训记录 | `training-records-tab` | Wired tab |
| `marketplace` | `task-list` | 任务列表 | `task-list-tab` | Wired tab |
| `marketplace` | `publish-task` | 发布任务 | `publish-task-tab` | Wired tab |
| `marketplace` | `my-applications` | 我的报名 | `my-applications-tab` | Wired tab |
| `marketplace` | `task-management` | 任务管理 | `task-management-tab` | Wired tab |
| `analytics` | `expert-distribution` | 专家分布 | `expert-distribution-tab` | Wired tab |
| `analytics` | `work-statistics` | 工作统计 | `work-statistics-tab` | Wired tab |
| `analytics` | `demand-matching` | 需求匹配 | `demand-matching-tab` | Wired tab |
| `analytics` | `performance-analysis` | 绩效分析 | `performance-analysis-tab` | Wired tab |
| `settings` | `general-settings` | 通用设置 | `general-settings-tab` | Wired tab |
| `settings` | `user-profile` | 个人资料 | `user-profile-tab` | Wired tab |
| `settings` | `security` | 安全设置 | `security-tab` | Wired tab |
| `settings` | `notifications` | 通知设置 | `notifications-tab` | Wired tab |
| `data-tasks` | `task-overview` | 任务概览 | `task-overview-tab` | Wired tab |
| `data-tasks` | `task-list-tab` | 任务列表 | `task-list-tab-tab` | Wired tab, rename recommended |
| `data-tasks` | `task-assignment` | 任务分配 | `task-assignment-tab` | Wired tab |
| `data-tasks` | `task-statistics` | 任务统计 | `task-statistics-tab` | Wired tab |
| `batch-management` | `batch-list` | 批次列表 | `batch-list-tab` | Wired tab |
| `batch-management` | `batch-stats` | 批次统计 | `batch-stats-tab` | Wired tab |
| `batch-management` | `batch-export` | 导入导出 | `batch-export-tab` | Wired tab |
| `project-stats` | `team-stats` | 团队统计 | `team-stats-tab` | Wired tab |
| `project-stats` | `member-stats` | 成员统计 | `member-stats-tab` | Wired tab |
| `project-stats` | `project-analysis` | 项目分析 | `project-analysis-tab` | Wired tab |
| `project-settings` | `basic-settings` | 基础设置 | `basic-settings-tab` | Wired tab |
| `project-settings` | `label-settings` | 标签设置 | `label-settings-tab` | Wired tab |
| `project-settings` | `tool-settings` | 工具设置 | `tool-settings-tab` | Wired tab |
| `project-settings` | `ai-tool-settings` | 智能工具配置 | `ai-tool-settings-tab` | Wired tab |
| `project-settings` | `member-config` | 成员配置 | `member-config-tab` | Wired tab |

Naming issue:

- `data-tasks` uses `data-tab="task-list-tab"`, which produces `id="task-list-tab-tab"`.
- It works today, but the later cleanup should rename the tab key to `task-list` inside a scoped registry to avoid confusing route/action names.

## 5. Button and Action Audit

Classification rules:

| Status | Meaning |
|---|---|
| `wired` | Control performs a real local behavior now, such as route switch, tab switch, theme toggle, or chart selector update. |
| `visual-only` | Control is a prototype affordance with no handler and no backend call. It must not be treated as product-complete. |
| `to-wire` | Control should become real in the next implementation pass. It needs a `data-action`, handler, and success/error state. |
| `disabled` | Control is intentionally unavailable and must explain why via visible state or tooltip/copy. |

Current wired controls:

| Control | Status | Notes |
|---|---|---|
| Sidebar route links | `wired` | Uses `.sidebar-item[data-section]`, toggles sections, updates hash. |
| Tab buttons | `wired` | Uses `.tab[data-tab]`, scoped to the current section. |
| Theme toggle | `wired` | Toggles `dark` class and persists `localStorage.theme`. |
| Action drawer | `wired` | Opens for registered `data-action` controls and closes from backdrop or close button. |
| Footer help/docs/contact buttons | `wired` | Replaced dead `href="#"` links with `data-action` buttons. |
| Dashboard priority flows | `wired` | Risk review, reviewer assignment, and project queue actions open real operational flows or route to Projects. |
| Runtime prototype action coverage | `wired` | Remaining enabled business buttons receive `data-action="prototype-action"` at load and open a contextual panel. |
| Runtime control design classes | `wired` | Buttons receive semantic visual classes for row actions, icon buttons, pagination, tools, action tiles, danger actions, and ghost actions. |
| Runtime responsive table classes | `wired` | Table wrappers and tables receive shared scroll/min-width classes so data tables remain usable on mobile without page-level overflow. |
| Runtime global detail classes | `wired` | Section headers, tab strips, filter bars, stat cards, task cards, metadata rows, and disabled reasons receive shared system styling across routes. |
| Form draft feedback | `wired` | Inputs, selects, textareas, checkboxes, and ranges show local draft feedback on change. |
| Project management flows | `wired` | Project controls resolve to create/filter/detail/edit/delete/page actions with project-context panels. |
| Internal hash links | `wired` | Non-sidebar links such as dashboard “查看全部” route through the same section switcher. |
| Mobile nav accessibility | `wired` | Sidebar links have `aria-label`s and use Font Awesome 4 icons that render in the loaded icon set. |
| Drawer text safety | `wired` | Action drawer body uses text nodes instead of dynamic `innerHTML`. |
| Expert radar selector | `wired` | Inline `onchange="updateExpertRadarChart()"`; later should move into action registry. |
| Chart rendering | `wired` | Static Chart.js datasets render on `DOMContentLoaded`. |

Current visual-only controls by route:

| Route | Visual-only examples | Required later action category |
|---|---|---|
| `dashboard` | AI signal detail, risk review, reviewer assignment, project queue, row detail buttons | `show-ai-signals`, `review-risk-tasks`, `assign-reviewers`, `navigate-projects`, `open-project-detail` |
| `annotation` | New task, tools, labels, undo/redo, save, submit, skip | `claim-task`, `canvas-tool`, `label-select`, `draft-save`, `submit-task`, `skip-task` |
| `projects` | Create project, filter/search, view/edit/delete, pagination | `create-project`, `filter-projects`, `open-project`, `edit-project`, `delete-project`, `page-projects` |
| `team` | Invite member, view all, assign/review, edit member | `invite-member`, `open-member`, `assign-work`, `edit-member` |
| `models` | Create model, run model, configure, save pre-annotation, active learning actions | `create-model`, `run-model`, `configure-model`, `save-preannotation`, `start-active-learning` |
| `experts` | Invite expert, search/filter, view profile, message, rating/certification/training actions | `invite-expert`, `filter-experts`, `open-expert`, `message-expert`, `certify-expert` |
| `marketplace` | Publish demand, apply, view details, cancel, manage task | `publish-demand`, `apply-demand`, `open-demand`, `cancel-application`, `manage-demand` |
| `analytics` | Mostly chart tabs; future export/filter controls should be explicit | `filter-analytics`, `export-analytics` |
| `settings` | Save settings, upload avatar, change password, save notification prefs | `save-settings`, `upload-avatar`, `change-password`, `save-notifications` |
| `data-tasks` | Create task, search/filter, view/edit/delete, assign | `create-task`, `filter-tasks`, `open-task`, `edit-task`, `delete-task`, `assign-task` |
| `batch-management` | Create/import batch, export, view/edit/download | `create-batch`, `import-batch`, `export-batch`, `open-batch`, `edit-batch`, `download-batch` |
| `project-stats` | Member stats filters and export buttons | `filter-project-stats`, `export-project-stats` |
| `project-settings` | Save project, add/edit/delete labels, save tool settings, AI config, member roles | `save-project-settings`, `upsert-label`, `delete-label`, `save-tool-settings`, `save-ai-tools`, `update-member-role` |

Disabled controls:

| Location | Current count | Rule |
|---|---:|---|
| Marketplace task cards | 2 | Keep disabled until capacity or eligibility conditions are satisfied; add explicit reason copy before production. |

Footer actions:

| Link text | Current behavior | Required later behavior |
|---|---|---|
| 帮助中心 | Opens action drawer | Open help center route or external docs URL. |
| 使用文档 | Opens action drawer | Open product documentation route or external docs URL. |
| 联系我们 | Opens action drawer | Open contact modal or support URL. |

Required later action registry shape:

The current `actionRegistry` in `index.html` is a UI-only registry. It is allowed to open panels, explain planned behavior, and prevent dead clicks, but it must not call planned backend endpoints. The production/API registry should evolve toward this shape after backend routes exist:

```js
const actionRegistry = {
  "claim-task": { mode: "api", endpoint: "POST /v1/tasks/claim" },
  "submit-task": { mode: "api", endpoint: "POST /v1/tasks/{task_id}/submit" },
  "open-project-detail": { mode: "drawer" },
  "export-analytics": { mode: "download" },
  "coming-soon": { mode: "disabled" }
};
```

Every enabled button must receive a `data-action` that exists in the registry, or it must be converted to a route link/tab button/form submit with a documented behavior.

## 6. Backend Map

Current backend source files:

| File | Responsibility |
|---|---|
| `backend/api/main.py` | FastAPI app setup and health route. |
| `backend/api/events.py` | Append-only event ingestion routes. |
| `backend/api/models.py` | Pydantic v2 API models mirroring the database schema. |
| `backend/db/schema.sql` | Postgres schema, enums, tables, constraints, indexes, triggers. |
| `backend/tests/test_events.py` | Integration tests for label and telemetry event ingestion. |

Live routes:

| Method | Path | Status | Purpose |
|---|---|---|---|
| `GET` | `/healthz` | Available | Backend health check. Returns `db: unavailable` instead of failing startup when Postgres is down, and re-checks DB availability on each request. |
| `POST` | `/v1/events/label` | Available | Append-only label mutation events. |
| `POST` | `/v1/events/telemetry` | Available | Append-only UX/session/canvas telemetry events. |

Planned route groups:

| Group | Planned endpoint examples | Frontend routes served | Status |
|---|---|---|---|
| Dashboard summary | `GET /v1/dashboard/summary` | `dashboard` | Planned |
| Projects | `GET /v1/projects`, `POST /v1/projects`, `GET /v1/projects/{project_id}` | `projects`, `project-settings`, `project-stats` | Planned |
| Tasks and queue | `GET /v1/tasks`, `POST /v1/tasks`, `POST /v1/tasks/claim`, `POST /v1/tasks/{task_id}/submit` | `annotation`, `data-tasks` | Planned |
| Batches | `GET /v1/batches`, `POST /v1/batches`, `POST /v1/batches/{batch_id}/export` | `batch-management` | Planned |
| Experts | `GET /v1/experts`, `GET /v1/experts/matches`, `POST /v1/experts/invitations` | `experts`, `marketplace` | Planned |
| Models | `GET /v1/models`, `POST /v1/models/{model_id}/run`, `PUT /v1/models/pre-annotation` | `models`, `project-settings` | Planned |
| Analytics | `GET /v1/analytics/overview`, `GET /v1/analytics/project/{project_id}` | `analytics`, `project-stats` | Planned |
| Team and settings | `GET /v1/team`, `POST /v1/team/invitations`, `PUT /v1/settings` | `team`, `settings` | Planned |

Important backend boundary:

- Do not wire frontend buttons to planned endpoints until those endpoints exist and are tested.
- Event ingestion can be wired first for telemetry because it already exists.
- Business data reads and writes need new backend routes before the UI can become production-functional.

## 7. Frontend Wiring Rules

No enabled clickable control may be left ambiguous.

For each clickable element, choose exactly one behavior:

| Behavior | Required implementation |
|---|---|
| Route navigation | Use `href="#route"` plus `data-section`, with a matching `route-section`. |
| Tab switch | Use `data-tab`, with a matching scoped `tab-content` id. |
| Modal/drawer | Use `data-action`, open a named panel, support close/cancel. |
| API action | Use `data-action`, call an available backend route, show loading/success/error. |
| Download/export | Use `data-action`, show progress and empty/error states. |
| Disabled | Add `disabled`, clear visual style, and reason text or tooltip. |
| Visual-only prototype | Allowed only in design demos; mark in this document and avoid production wording. |

Minimum states for `to-wire` controls:

| State | Requirement |
|---|---|
| Idle | Clear label and icon. |
| Loading | Prevent duplicate submission. |
| Success | Confirm action or update visible data. |
| Error | Show recoverable message. |
| Empty | Explain when no data exists. |
| Unauthorized | Block action and explain role requirement. |

## 8. Misconnection Checklist

Run this checklist before and after each UI wiring pass:

- Every `.sidebar-item[data-section]` has a matching `#<section>-section`.
- Every route hash opens exactly one visible `.section`.
- Every `.tab[data-tab]` has a matching scoped `#<tab>-tab`.
- Tab clicks do not hide content in another section.
- There are no duplicate `id` values.
- No enabled button is missing `data-action` unless it is a route, tab, form submit, or documented local control.
- No `href="#"` remains unless it is intentionally prevented and has a real handler.
- Disabled buttons have visible reason copy or a tooltip.
- API-backed actions only call routes listed as `Available`.
- Planned endpoints are documented as `Planned`, not used by production handlers.
- Action drawer content from fields, rows, or backend data is rendered as text, not dynamic HTML.
- Mobile sidebar items have meaningful labels and visible icons from the loaded icon library.
- Console is clean except known Tailwind CDN development warnings.
- Broken images count is zero.

Recommended static audit command:

```bash
python3 - <<'PY'
from pathlib import Path
import re
from collections import Counter
html = Path("index.html").read_text()
sections = re.findall(r'<section[^>]+id="([^"]+-section)"', html)
nav = re.findall(r'class="[^"]*sidebar-item[^"]*"[^>]*data-section="([^"]+)"|data-section="([^"]+)"[^>]*class="[^"]*sidebar-item', html)
nav = [a or b for a, b in nav]
tabs = re.findall(r'<button[^>]+class="[^"]*\btab\b[^"]*"[^>]+data-tab="([^"]+)"', html)
tab_contents = re.findall(r'<div[^>]+id="([^"]+-tab)"[^>]+class="[^"]*\btab-content\b', html)
ids = re.findall(r'\bid="([^"]+)"', html)
print("missing_sections_for_nav", [n for n in nav if f"{n}-section" not in sections])
print("orphan_sections", [s for s in sections if s[:-8] not in nav])
print("missing_tab_contents", [t for t in tabs if f"{t}-tab" not in tab_contents])
print("duplicate_ids", [k for k, v in Counter(ids).items() if v > 1])
print("buttons", len(re.findall(r"<button\b", html)))
print("disabled_buttons", len(re.findall(r"<button[^>]*\bdisabled\b", html)))
print("data_action_count", len(re.findall(r"data-action=", html)))
PY
```

## 9. Implementation Order for Later Code Pass

1. Keep the UI-only action registry active so no enabled control is silent.
2. Convert route-level prototype actions into named action groups, starting with Projects.
3. Add modal/drawer shells for create/edit/detail flows where table context matters.
4. Wire existing backend event ingestion for telemetry events.
5. Add backend read APIs for dashboard, projects, tasks, experts, models, and analytics.
6. Replace static datasets with API-backed adapters and mock fallback data.
7. Upgrade UI-only actions into API-capable actions only when the corresponding backend route is available and tested.
8. Run browser QA across every route, tab, and major button state.
9. Only after wiring is stable, continue larger visual redesign from the Figma screens.

## 10. Verification Plan

Static frontend verification:

- Route count: `13`.
- Section count: `13`.
- Missing route/section pairs: `0`.
- Tab count: `34`.
- Missing tab content: `0`.
- Duplicate ids: `0`.
- Button count is tracked; current count is `239`.
- Current source `data-action` count is `8`.
- Current runtime action button count is `202`.
- Current runtime enabled business buttons missing an action is `0`.
- Empty `href="#"` links should remain at `0`.

Browser verification:

- Load `http://127.0.0.1:8000/index.html`.
- Click every sidebar item.
- Click every tab group.
- Toggle theme.
- Inspect console errors.
- Check broken images.
- Verify desktop and mobile viewports.

Per-slice evidence rule:

- Every implementation slice must include one desktop visual check with a screenshot path.
- Every implementation slice must include one mobile responsiveness check, normally at `390x844`, with no page-level horizontal overflow.
- Each slice must record the route or action tested, the active section, console error count, and whether the action drawer/toast fits the viewport.
- If backend behavior changes in the slice, run a backend command for that behavior and report whether missing local services blocked deeper tests.

Evidence from the current implementation pass:

| Slice | Desktop visual check | Mobile responsiveness check | Result |
|---|---|---|---|
| Footer actions | `/tmp/xingju-crm-action-panel.png`; footer help, docs, and contact actions open drawers; console errors `0`. | `/tmp/xingju-crm-action-panel-mobile.png`; `390x844`, no horizontal overflow, drawer fit as bottom sheet. | Passed |
| Dashboard AI signal action | `/tmp/xingju-crm-ai-signal-desktop.png`; `AI 已分析 18 个信号` is a real button and opens `18 个运营信号`; missing actions `0`, console errors `0`. | `/tmp/xingju-crm-ai-signal-mobile.png`; `390x844`, drawer fits as bottom sheet, no horizontal overflow, missing actions `0`. | Passed |
| Header noise cleanup | `/tmp/xingju-crm-remove-header-ai-desktop.png`; removed redundant `AI运营中枢在线` header pill, missing actions `0`, console errors `0`. | `/tmp/xingju-crm-remove-header-ai-mobile.png`; `390x844`, header remains readable, no horizontal overflow, missing actions `0`. | Passed |
| Dashboard report-action cleanup | `/tmp/xingju-crm-remove-generate-brief-desktop.png`; removed `生成简报` from the first-screen action area, kept `AI 已分析 18 个信号`, missing actions `0`, console errors `0`. | `/tmp/xingju-crm-remove-generate-brief-mobile.png`; `390x844`, action area remains readable, no horizontal overflow, missing actions `0`. | Passed |
| Dashboard admin metric cleanup | `/tmp/xingju-crm-dashboard-admin-detail-desktop.png`; removed saved-hours lead metric, promoted high-risk review, reviewer gap, and active queue, risk definition visible, missing actions `0`, console errors `0`. | `/tmp/xingju-crm-dashboard-admin-detail-mobile.png`; `390x844`, cards remain readable, no horizontal overflow, missing actions `0`. | Passed |
| Projects admin queue detail | `/tmp/xingju-crm-projects-admin-detail-desktop.png`; added project health summary, owner, deadline risk, next action, and current operational dates; project detail action opened drawer, missing actions `0`, console errors `0`. | `/tmp/xingju-crm-projects-admin-detail-mobile.png`; `390x844`, table remains contained in horizontal scroller, page has no horizontal overflow, missing actions `0`. | Passed |
| Deadline language cleanup | `/tmp/xingju-crm-deadline-language-desktop.png`; replaced confusing acronym copy with `截止` and `截止风险`; risk means less than 24h to deadline, overdue, quality drop, or reviewer shortage; missing actions `0`, console errors `0`. | `/tmp/xingju-crm-deadline-language-mobile.png`; `390x844`, deadline wording fits, table remains contained in horizontal scroller, no page overflow. | Passed |
| Analytics KPI redesign | `/tmp/xingju-crm-analytics-kpi-redesign-desktop.png`; replaced vague realtime expert count with online reviewer capacity, denominator, medical reviewer gap, and redesigned all analytics KPI cards; missing actions `0`, console errors `0`. | `/tmp/xingju-crm-analytics-kpi-redesign-mobile.png`; `390x844`, KPI cards stack to one column, no horizontal overflow, missing actions `0`. | Passed |
| System responsive touch targets | `/tmp/xingju-crm-responsive-touch-targets-desktop.png`; table-heavy batch actions render at `40x40`, full responsive audit covered 65 route/viewport combinations with issue count `0`. | `/tmp/xingju-crm-responsive-touch-targets-mobile.png`; `390x844`, row actions remain `40x40`, table stays contained in horizontal scroller, no page overflow. | Passed |
| Marketplace demand detail | `/tmp/xingju-crm-marketplace-admin-detail-desktop.png`; added operational summary, redesigned visible demand cards with client/owner, budget, deadline, and match progress; missing actions `0`, console errors `0`. | `/tmp/xingju-crm-marketplace-admin-detail-mobile.png`; `390x844`, summary and demand cards stack to one column, no horizontal overflow, missing actions `0`. | Passed |
| Marketplace dynamic task rendering | `/tmp/xingju-crm-marketplace-dynamic-tasks-desktop.png`; task cards now render from `marketplaceTasks`, page 2 shows a different task set, search filters to `激光雷达点云标注`, no hardcoded `下一步：` recommendations, missing actions `0`, console errors `0`. | `/tmp/xingju-crm-marketplace-dynamic-tasks-mobile.png`; `390x844`, cards remain data-backed, grid stacks to one column, no horizontal overflow, missing actions `0`. | Passed |
| Marketplace detail action clarity | `/tmp/xingju-crm-marketplace-detail-label-buttons-desktop.png` and `/tmp/xingju-crm-marketplace-detail-label-desktop.png`; replaced ambiguous icon-only task detail action with visible `查看详情`, and clicking it opens the task context panel; missing actions `0`, console errors `0`. | `/tmp/xingju-crm-marketplace-detail-label-buttons-mobile.png` and `/tmp/xingju-crm-marketplace-detail-label-mobile.png`; `390x844`, visible detail labels keep 40px touch target, panel fits as bottom sheet, no horizontal overflow. | Passed |
| Sticky sidebar and content scroll | `/tmp/xingju-crm-sticky-sidebar-desktop.png`; document body is locked, `.app-content` scrolls to `650px`, sidebar top stays fixed at header bottom, missing actions `0`, console errors `0`. | `/tmp/xingju-crm-sticky-sidebar-mobile.png`; `390x844`, content scrolls to `900px`, sidebar remains fixed at header bottom, body scroll stays `0`, no horizontal overflow. | Passed |
| Header brand alignment | `/tmp/xingju-crm-header-left-align-desktop.png`; header uses full-width `.app-header-inner`, brand starts at `16px`, title starts at `60px`, no centered max-width container; missing actions `0`, console errors `0`. | `/tmp/xingju-crm-header-left-align-mobile.png`; `390x844`, brand starts at `16px`, title fits before account controls, no horizontal overflow, body scroll remains locked. | Passed |
| Header SVG brand redesign | `/tmp/xingju-crm-brand-svg-redesign-desktop.png`; replaced button-like Font Awesome star wrapper with coded inline SVG data-constellation mark, logo left `16px`, not inside a button, missing actions `0`, console errors `0`. | `/tmp/xingju-crm-brand-svg-redesign-mobile.png`; `390x844`, SVG mark remains `39px`, title fits before account controls, no horizontal overflow. | Passed |
| Model card metric cleanup | `/tmp/xingju-crm-models-status-metric-desktop.png`; removed visible file-size rows from model cards and replaced them with `上线状态` values such as `生产可用`, `评估通过`, and `待复核`; missing actions `0`, console errors `0`. | `/tmp/xingju-crm-models-status-metric-mobile.png`; `390x844`, status rows remain readable, no `大小` label, no horizontal overflow, body scroll stays locked. | Passed |
| Model quality meter redesign | `/tmp/xingju-crm-models-quality-meter-desktop.png`; replaced plain `准确率` rows with `质量通过率` visual meters across 5 model cards; first meter renders `92.5%` with rail width `92.5%`, missing actions `0`, console errors `0`. | `/tmp/xingju-crm-models-quality-meter-mobile.png`; `390x844`, meter remains readable and touch controls fit, no horizontal overflow, body scroll stays locked. | Passed |
| Model custom graphics | `/tmp/xingju-crm-models-custom-graphics-desktop.png`; added custom coded SVG graphics for SAM segmentation, YOLO detection, medical CT, 3D point cloud, and video analysis; no external image assets, missing actions `0`, console errors `0`. | `/tmp/xingju-crm-models-custom-graphics-mobile.png`; `390x844`, all five SVG graphics remain `40x40`, model identity headers fit, no horizontal overflow. | Passed |
| Runtime prototype action coverage | `/tmp/xingju-crm-runtime-action-panel.png`; runtime business buttons `199`, missing actions `0`. | `/tmp/xingju-crm-runtime-action-mobile.png`; `390x844`, missing actions `0`, drawer fit as bottom sheet. | Passed |
| Dashboard operational priority flows | `/tmp/xingju-crm-dashboard-priority.png`; risk review opened `风险任务复核`; project queue action routed to Projects; missing actions `0`. | `/tmp/xingju-crm-dashboard-priority-mobile.png`; `390x844`, no horizontal overflow, drawer fit as bottom sheet. | Passed |
| Real workflow copy cleanup | `/tmp/xingju-crm-real-workflow-copy.png`; generic Team action opened a workflow panel with no implementation-language copy; missing actions `0`. | `/tmp/xingju-crm-real-workflow-copy-mobile.png`; `390x844`, no horizontal overflow, drawer fit as bottom sheet, console errors `0`. | Passed |
| Form draft feedback | `/tmp/xingju-crm-form-feedback.png`; settings select change showed `本地草稿已更新`. | `/tmp/xingju-crm-form-feedback-mobile.png`; `390x844`, toast fit viewport, no horizontal overflow. | Passed |
| Project management named actions | `/tmp/xingju-crm-project-flow.png`; project actions resolved to create/filter/detail/edit/delete/page. | `/tmp/xingju-crm-project-flow-mobile.png`; `390x844`, project detail drawer fit as bottom sheet. | Passed |
| Route/accessibility/safe drawer fixes | `/tmp/xingju-crm-bugfix-visual.png`; dashboard `查看全部` switched to Projects, invalid sidebar icons `0`, injected drawer images `0`. | `/tmp/xingju-crm-bugfix-mobile.png`; `390x844`, sidebar labels complete, invalid icons `0`, no horizontal overflow. | Passed |
| Control design language | `/tmp/xingju-crm-control-polish-projects-desktop.png`; Projects row actions `15`, pagination buttons `5`, missing actions `0`, console errors `0`. | `/tmp/xingju-crm-control-polish-projects-mobile.png`; `390x844`, filter labels no longer compress vertically, table scrolls inside the card, no page overflow. | Passed |
| Annotation controls and tools | `/tmp/xingju-crm-control-polish-annotation-desktop.png`; Annotation tool buttons `7`, icon buttons `7`, missing actions `0`, console errors `0`. | `/tmp/xingju-crm-control-polish-annotation-mobile.png`; `390x844`, filter grid stacks cleanly, no page overflow, missing actions `0`. | Passed |
| System-wide table language | `/tmp/xingju-crm-control-polish-experts-desktop.png`; Experts table received shared table class, row actions `10`, missing actions `0`, console errors `0`. | `/tmp/xingju-crm-control-polish-experts-mobile.png`; `390x844`, table scrolls inside its card, no page overflow, missing actions `0`. | Passed |
| Global detail language | `/tmp/xingju-crm-global-detail-marketplace-desktop.png`; Marketplace headers, tabs, filters, task cards, disabled reasons, and metadata rows use shared classes; console errors `0`. | `/tmp/xingju-crm-global-detail-marketplace-mobile.png`; `390x844`, tabs scroll in-strip, filters stack, disabled reasons visible, no page overflow. | Passed |
| Cross-route detail spot checks | `/tmp/xingju-crm-global-detail-data-tasks-desktop.png`; Data-task KPI cards and tabs use shared styling. | `/tmp/xingju-crm-global-detail-settings-mobile.png`; `390x844`, settings tabs and form controls remain readable, no page overflow. | Passed |
| Final route/tab sweep | Headless desktop sweep: routes `13`, route failures `0`, tabs `34`, tab failures `0`, broken images `0`, console errors `0`, missing actions `0`. | `/tmp/xingju-crm-final-mobile.png`; `390x844`, no horizontal overflow, project detail drawer fit as bottom sheet, console errors `0`. | Passed |

Backend verification:

- `GET /healthz` returns success.
- Backend event tests pass for `/v1/events/label` and `/v1/events/telemetry`.
- Planned endpoints are not documented as live until tests exist.

## 11. Assumptions

- Correct project root is `/Users/peter/Downloads/project/projects`.
- This document describes current structure and next wiring decisions; it does not claim all controls are already functional.
- The current frontend remains static until a later implementation pass wires actions and APIs.
- `backend/api/models.py` and `backend/db/schema.sql` are the backend contract sources.
- Visual redesign should happen after the action registry removes dead functionality risk.
