# CRM Control Design Language Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Xingju CRM controls feel like one coherent operational design system while preserving no-dead-button behavior.

**Architecture:** Keep the static single-file app intact. Add a shared CSS control layer and a small runtime classifier that assigns semantic classes to existing buttons without changing the route/tab/action wiring model.

**Tech Stack:** Static HTML, Tailwind CDN, vanilla JavaScript, Font Awesome 4, Browser plugin QA.

---

### Task 1: Shared Control System

**Files:**
- Modify: `/Users/peter/Downloads/project/projects/index.html`
- Create: `/Users/peter/Downloads/project/projects/tests/control-design-audit.mjs`

- [ ] **Step 1: Write the failing test**

Create a static audit that requires shared control classes and runtime class assignment:

```js
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const html = readFileSync(resolve('index.html'), 'utf8');

const requiredSelectors = [
  '.btn-icon',
  '.btn-row-action',
  '.btn-pagination',
  '.btn-tool',
  '.btn-action-tile',
  '.btn-danger',
  '.btn-ghost',
];

for (const selector of requiredSelectors) {
  assert.ok(html.includes(selector), `missing shared control selector ${selector}`);
}

assert.match(html, /function\s+assignControlDesignClasses\s*\(/, 'missing assignControlDesignClasses function');
assert.match(html, /assignControlDesignClasses\(\);/, 'assignControlDesignClasses is not called during startup');
assert.match(html, /button\.classList\.add\('btn-row-action'/, 'row action buttons are not classified');
assert.match(html, /button\.classList\.add\('btn-icon'/, 'icon buttons are not classified');
assert.match(html, /button\.classList\.add\('btn-pagination'/, 'pagination buttons are not classified');
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node tests/control-design-audit.mjs`

Expected: fail with a missing selector or function assertion.

- [ ] **Step 3: Implement minimal control system**

In `index.html`, add CSS classes for button variants, row actions, icon buttons, pagination, tool buttons, and action tiles. Add `assignControlDesignClasses()` and call it after `assignPrototypeActions()`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node tests/control-design-audit.mjs`

Expected: no output and exit code `0`.

- [ ] **Step 5: Browser QA**

Run desktop and mobile browser checks on:
- `#projects`
- `#annotation`
- `#dashboard`

Verify no horizontal overflow, no console errors, and zero enabled business buttons missing `data-action`.
