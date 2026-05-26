# The Annotation Signal — The Key to High-Quality Synthetic Data

## Premise

Off-the-shelf medical synthesis (MAISI, RoentGen, ControlNet-medical-LoRA) treats annotation as flat geometry: a binary mask conditioning the generator. The result is what you'd expect — generic synthetic medical images with a label that's correct by construction but otherwise unenriched.

Our backend captures something different. Every annotation is the endpoint of a **journey**: clicks, hovers, undos, edits, hesitations, peer disagreement, self-reported confidence, adjudication outcomes, rubric-version snapshots. Most of these signals are *not in any public dataset*, are *not reproducible from the final mask*, and are *exactly the things that make a synthetic dataset clinically useful* rather than just "looks medical."

The claim in this document: **the annotation signal — not the generator — is what makes synthetic data high-quality.** Anyone can run MAISI. What nobody else has is our event stream.

This doc is the design exercise of taking that claim seriously: what we collect today, what each signal unlocks for generation, what we should add to collection because we now know we'll need it, and how the data flywheel compounds quality over time.

---

## 1. What we already collect (and don't use yet for generation)

A snapshot of the existing schema, organized by what each signal *could* condition.

### 1.1 Geometric precision proxies

The strongest *unsupervised* accuracy signal — visible only because we capture the journey, not just the destination.

- **`first_click_xy` vs final corner XY** (`ObjectCreatedPayload` in `models.py`). If the first click lands ≈ at the final corner, the annotator saw the boundary. If first click is far and gets adjusted, they were estimating.
- **Vertex-perturbation distance** (`object.edited` events with `delta_px`). How far each vertex moved from initial placement. Aggregate across an object = a "drawing confidence" map.
- **Edit type sequence** — `vertex_move` vs `resize` vs `reshape` vs `mask_paint`. Different patterns reveal whether the annotator was refining a near-correct prediction or replacing a wrong one.

**Synthesis use:** these become **per-object saliency conditioning**. We can generate synthetic objects whose visual saliency matches the realistic distribution of how-hard-to-spot the real ones are. A nodule that radiologists hover-then-redraw is qualitatively different from one they click-once and submit — and that difference is information the generator can learn to reproduce.

### 1.2 Multi-annotator distributions (never collapsed)

Per-annotator label rows survive at storage level. Multiple annotators on the same task each get their own `labels` row with their own `client_object_id`. This is the schema's load-bearing decision — and it's the load-bearing decision for synthesis quality too.

- **Per-pixel disagreement maps.** When N annotators draw the same lesion on the same task, the union-of-masks tells you where everyone agrees and the boundary band tells you where they don't. This is a continuous *probability map*, not a binary mask.
- **Boundary uncertainty** — for paired bilateral structures, the asymmetry in left-vs-right per-annotator drawings reveals which side is harder.
- **Class-level disagreement** — captured via `class.changed` events and the Cohen-kappa values in `gold_outcomes`.

**Synthesis use:** **fuzzy masks for generation**. Instead of conditioning a diffusion model on a binary mask, condition on the multi-annotator probability map. The generator learns to produce images where the *boundary ambiguity itself* matches what real radiologists would see. Downstream models trained on these get correctly calibrated uncertainty for free.

This is genuinely novel — public datasets like LIDC-IDRI have per-radiologist labels (4 readers) but no platform productizes them as generation conditioning. Multi-rater synthesis becomes our default; everyone else's modal.

### 1.3 Hover and hesitation

- **`hover.observed`** events with target object/region and duration. Aggregate over an image = a spatial heatmap of where the annotator's attention concentrated before deciding.
- **Time-to-first-click** (`task.opened` → `object.first_click` delta). Per-task difficulty proxy.
- **Idle-during-task** intervals. Distinguishes "this annotator stepped away" from "this annotator was actively analyzing."

**Synthesis use:** **attention-conditioned generation.** Generate images where the spatially difficult region (matches where real annotators hovered longest) is itself ambiguous in the synthetic image — not a sharp pristine lesion in a sea of normal tissue, but the kind of borderline case real radiologists actually have to think about.

### 1.4 Self-reported and implicit confidence

- **`self_confidence`** (slider, optional, on the `labels` row).
- **`self_unsure`** boolean with `self_unsure_reason` enum (ambiguous_class / blurry_image / edge_case / taxonomy_gap / needs_SME / other).
- **`presence`** three-state (TRUE / FALSE / NULL=uncertain) — the CheXpert-derived signal for binary findings.

**Synthesis use:** **soft-label generation.** Synthetic samples don't just carry a hard class label — they carry a confidence distribution drawn from the empirical real-annotator confidence distribution for that case type. Downstream models trained on these produce calibrated uncertainty rather than overconfident binary predictions.

### 1.5 Adjudication and disagreement-resolved cases

- **`adjudication_outcomes.disputed_label_ids[]`** — which labels were in conflict.
- **`labels.superseded_by`** + **`labels.adjudicated_by`** — the resolution trajectory.
- **`gold_outcomes.annotator_disagreed`** — annotator hit "I disagree with the reference" on a gold task. This is potentially spec-drift signal, not just an error.

**Synthesis use:** **counterfactual pair sourcing.** The cases where annotators most disagree are the most clinically interesting cases — the boundary cases. Use both versions (annotator A's drawing, annotator B's drawing) as paired conditioning to generate counterfactual pairs that span the real-world disagreement axis. This is Step 5 of METHOD.md, sourced from real annotation behavior rather than synthetic perturbation.

### 1.6 Pre-annotation engagement pattern

- **`ai_assist_disclosed_at_ms`** — when the AI suggestion was visible relative to task open.
- **`ai_assist_accepted_unchanged`** — did the annotator change the model's proposal?
- **`labels.origin`** — `human` vs `human_edited` vs `model_accepted`.
- **Per-object accept/edit/reject** pattern from `object.edited` event count and `delta_px`.

**Synthesis use:** **model-difficulty conditioning.** Cases that humans accept unchanged from pre-annotation = the easy distribution; the model already knows it. Cases humans edit heavily = the gap. Generate more synthetic data biased toward the heavy-edit distribution. Active-learning loop, but for synthesis instead of human queue prioritization.

### 1.7 Spec-version provenance

- **`labels.rubric_id`** + **`labels.protocol_version`** + **`labels.guideline_version_at_write`**.
- **`rubrics.json_schema`** for the structured attributes per rubric version.

**Synthesis use:** **spec-version-aware generation.** When BI-RADS 5.0 → 5.1 changes the definition of a category, conditioning the generator on rubric version lets us produce examples that respect the spec at that moment. Critical for replay: we can regenerate "what the model would have seen under v5.0" for retrospective audit.

### 1.8 Fatigue and session signals

- **Session start/end**, **focus loss**, **active vs idle ms**, **time-of-day patterns**.
- **Rolling-window per-annotator accuracy vs minutes-into-session** from `gold_outcomes`.

**Synthesis use:** **quality-weighted sampling.** Annotations from the high-accuracy phase of a session (typically minutes 15–60) become trusted; late-session annotations become noisier. Synthetic data conditioned on the trusted phase distribution has a higher floor of label quality.

---

## 2. How the signal stack changes each step of the method

Re-reading METHOD.md against the annotation signal. The five steps shift:

### Step 1 — Mask conditioning → **multi-channel annotation conditioning**

Instead of one binary mask, condition the generator on a tensor with explicit channels for:

| Channel | Source | Interpretation |
|---|---|---|
| Binary mask | majority vote across annotators | "object is here" |
| Probability map | per-pixel rate across N annotators | "boundary likelihood" |
| Hesitation heatmap | aggregated hover duration | "this is the hard region" |
| Saliency map | first-click XY distribution | "this is what radiologists notice first" |
| Self-confidence scalar | mean self_confidence per object | "annotators were this sure" |

ControlNet supports multi-channel conditioning natively. The generator now produces images whose ambiguity profile matches realistic clinical ambiguity, not synthetic noise around a sharp mask.

### Step 2 — Cross-model verification → **augmented with disagreement targeting**

Cross-model IoU is still the trust signal. But the threshold becomes *adaptive*: for cases where the multi-annotator probability map shows wide boundary disagreement, lower the cross-model IoU requirement to match — the generator was *supposed* to produce a fuzzy-boundary case. Holding ambiguous cases to sharp-boundary verification rejects exactly the most clinically valuable synthetics.

### Step 3 — Memorization rejection → **annotator-fingerprint check**

Same NN-search machinery, plus an additional check: does the synthetic image leak a recognizable *annotator style*? Per-annotator style is real (some draw tight, some draw loose, some over-zoom). A synthetic image whose mask boundary matches one specific annotator's style closer than the per-annotator distribution allows could leak which annotator was the conditioning source. Reject. This is a privacy concern that has no off-the-shelf equivalent.

### Step 4 — Variation sampling → **disagreement-frequency-weighted**

Don't sample uniformly across conditioning cases. **Up-sample the high-disagreement cases.** These are the cases where downstream models need the most help — they're the hard ones. Boost their representation in the synthetic set by a factor that matches the inverse of their real-data frequency. This is automatic active-learning for synthesis.

### Step 5 — Counterfactual pairing → **adjudication-sourced pairs**

Rather than generating counterfactual pairs from scratch (synthetic anatomy with vs without pathology), source them from real adjudication records. Annotator A drew the boundary one way; annotator B drew it another way; the reviewer picked one. Use *both pre-adjudication drawings* as paired conditioning. The generator produces two synthetic images that differ in exactly the way two real radiologists differed. This is causal counterfactuals with real-world clinical grounding.

---

## 3. What we should *add* to annotation collection — because we now know we'll need it

The schema captures a lot already. There are a handful of signals worth adding *now*, while the cost is small, because retrofitting them later means re-annotating.

### 3.1 Continuous-pressure brush data (pathology, mask brush)

For mask annotation with a pressure-sensitive stylus, capture the pressure curve along the stroke. Heavy pressure = annotator confident; light feathering = uncertain edge. We currently capture only the resulting mask geometry. A `brush_pressure: list[float]` array per stroke gives us per-pixel confidence at no extra annotator effort.

### 3.2 Eye-tracking (optional, opt-in)

For radiologists who consent and have webcam-based gaze tracking enabled, capture fixation duration and saccade patterns. The gaze pattern *before* the first click reveals what the annotator considered before deciding — far richer than hover-with-cursor. Schema-wise: a `gaze_fixations` JSONB array on the task with `[{x, y, ms}]`. Opt-in by default, hard-disable in EU/PIPL contexts.

### 3.3 "What was hard about this" free-text on unsure submissions

We capture `self_unsure_reason` as an enum. Add `self_unsure_freetext` for the actual sentence. Radiologists are good at saying "I considered Lung-RADS 3 but the spiculation made me hedge to 4A" — that sentence is gold for spec-drift detection and for understanding which features mattered.

### 3.4 Annotator-pair concurrent timing on overlap tasks

For multi-annotator overlap, capture whether the two annotators worked the task concurrently or sequentially (and if sequential, the time gap). Concurrent disagreement = pure inter-rater variance. Sequential disagreement with a 2-week gap = could also be guideline-drift in the annotator's own practice. Different signals; we currently can't distinguish them.

### 3.5 Pre-annotation hover vs ignore

When a model's pre-annotation is visible, capture whether the annotator hovered over it *before* deciding to accept/edit/reject. An annotator who hovers and edits = engaged review. An annotator who immediately clicks accept without hover = rubber-stamping. The current `ai_assist_accepted_unchanged` boolean doesn't disambiguate.

### 3.6 Multi-rubric annotations on contested cases

When a case is genuinely ambiguous, ask the annotator to optionally annotate under *both* the current and prior rubric version. Pays for itself the first time a spec changes — we have ground truth on how the change matters.

---

## 4. The data flywheel — how this compounds

The structure is:

```
Annotation event stream
    │
    ▼
Aggregate to multi-annotator distributions per case
    │
    ▼
Use distributions as rich conditioning for generation
    │
    ▼
Synthetic samples carry the inherited annotation signal
(soft labels, calibrated uncertainty, realistic ambiguity)
    │
    ▼
Downstream models trained on these match real annotator behavior
    │
    ▼
The model's pre-annotations are more like real annotator labels
    │
    ▼
Annotators edit them less → faster, fewer corrections
    │
    ▼
Corrections that remain are concentrated in the genuinely hard cases
    │
    ▼
The hard-case annotation signal gets richer per cycle
    │
    ▼  (loop)
```

The thing that makes this compounding is that **the signal feeding generation is the same signal coming out**. We use multi-annotator agreement to condition generation; the resulting model produces predictions whose uncertainty matches multi-annotator agreement; downstream the platform measures that the model is "calibrated like a radiologist panel," not "calibrated like a single sharp predictor." That's a property no public-dataset-trained model has.

Every annotation we collect makes the next round of synthesis qualitatively better. Off-the-shelf medical synthesis cannot follow because they don't have the signal.

---

## 5. The minimum first slice

This is a method, not a pipeline. But to make the case to a skeptic, one concrete first slice:

**The experiment:** liver-lesion segmentation on commercial-clean abdominal CT (TotalSegmentator dataset + the small lesion subset of MSD).

1. **Real labels:** 500 cases, each annotated by 2–3 annotators on our platform. Capture per-pixel multi-rater agreement, hover heatmaps, first-click XYs, self-confidence per object.
2. **Two synthetic sets** generated with MAISI, both ~5000 volumes:
   - Set A: conditioned only on the majority-vote binary mask.
   - Set B: conditioned on the full annotation signal stack (binary mask + probability map + hesitation heatmap + saliency map + self-confidence scalar).
3. **Train two detectors** on (real + Set A) vs (real + Set B). Hold-out a real-only test set.
4. **Measure** per-class Dice + HD95 with bootstrap CIs, *plus* **calibration metrics** — expected calibration error, Brier score on lesion-presence, agreement-with-radiologist-panel uncertainty.

**Success criterion:** Set B doesn't have to beat Set A on aggregate Dice. It has to beat on **calibration** — its uncertainty must match real annotator panels more closely. That's the property no public-data-only model can have.

If this experiment passes, the annotation signal is genuinely the key. If it doesn't, the multi-channel conditioning isn't pulling its weight and we revert to single-mask. Either way, two H100-days of work tells us.

---

## 6. What this means in practice

- **The data we collect is the product.** Not the labels alone; the journey to the labels.
- **Per-annotator rows are never collapsed.** This is now non-negotiable for synthesis quality, not just for accuracy infra.
- **Multi-annotator overlap is generation infrastructure**, not just QA infrastructure. Plan the overlap rate around what synthesis needs (15–25% typical), not just around accuracy targets.
- **The event log is training data for generation.** Treat it that way in retention, backup, and access policy.
- **Schema additions in §3 should be in flight by the time the first generator goes online.** Retrofitting brush pressure or gaze data later means losing the signal from the months between.
- **The METHOD.md five-step composition stays valid**, but Step 1's "mask conditioning" expands to "multi-channel annotation-derived conditioning," and Step 5's counterfactual pairing sources from adjudication records, not synthetic perturbation.

---

## What we are explicitly *not* relying on

To make the contrast sharp:

- **Not relying on the generator being best-in-class.** MAISI is good enough. The signal is what differentiates us, not the architecture.
- **Not relying on more compute.** A 24GB GPU can run mask-conditioned diffusion. The signal makes the difference, not the FLOPs.
- **Not relying on having more public data.** We have less than Microsoft or Google. We do not need more; we need richer.
- **Not relying on radiologist-Turing-test fooling.** The synthetic images don't have to look indistinguishable from real to a radiologist. They have to *carry the signal* that makes downstream models behave like radiologist panels.

The bet: **the per-annotator-process signal that flows through our annotation backend is the actual moat of the company.** Everything else — generators, datasets, eval metrics, regulatory machinery — is downstream of it.
