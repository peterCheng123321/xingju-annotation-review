# Synthetic Data — Synthesis & Plan

Nine parallel research streams have completed. Reports 1–6 are the original 2026-Q1 foundation; 7–9 (added 2026-05-27) extend them into the frontier, the operational science, and the physics+hybrid toolkit. Reports live in `research/`. This document pulls the cross-cutting findings into a sequenced plan we can act on.

## Reports

**Foundation (original 6):**
1. [Medical-imaging diffusion landscape (2024–2026)](research/01-medical-diffusion-landscape.md)
2. [Bootstrap without in-house data + public dataset inventory](research/02-bootstrap-without-data.md)
3. [3D volumetric synthesis for CT/MRI](research/03-volumetric-3d-synthesis.md)
4. [Evaluation methodology for synthetic medical](research/04-evaluation-methodology.md)
5. [Regulatory + privacy implications](research/05-regulatory-privacy.md)
6. [Backend integration audit (our schema)](research/06-backend-integration-audit.md)

**Frontier & operations (added 2026-05-27):**
7. [Frontier generation methods 2025–2026 (DiT, flow matching, video, joint generation)](research/07-frontier-generation-methods-2025-2026.md)
8. [Quality engineering (counterfactuals, memorization, mixture ratios, gate architecture)](research/08-quality-engineering.md)
9. [Physics-grounded and hybrid pipelines (phantoms, differentiable rendering, China stack)](research/09-physics-grounded-and-hybrid-pipelines.md)

---

## TL;DR

We are **pre-data**, and that's fine. A labels-free month 0 is genuinely viable thanks to 2024–2026 medical foundation models (MAISI, MedSAM-2, TotalSegmentator, Grounded-SAM, RadDINO). The stack consolidation is real: **MONAI Generative + MAISI as backbone for CT, MedSAM-2 + Grounded-SAM as label oracles for everything, ControlNet-SDXL + medical LoRAs for 2D modalities.** Half of the obvious public datasets have license landmines for commercial use — the commercial-clean shortlist is small but workable. Evaluation must be a multi-metric panel, not FID alone. Regulation treats synthetic by inheritance from source data and downstream device. Our existing schema is ~80% there; needs additive migrations only (2 new tables, 3 new columns, 1 enum value).

---

## The five load-bearing decisions

### 1. Stack: MONAI Generative + MAISI

For CT (the highest-priority modality given user base), MAISI is the only open-source 3D generator that gets Hounsfield-unit calibration right. Apache-2.0 code, NVAIE-licensed weights (commercial OK with NVAIE license, otherwise research/non-prod — verify per-checkpoint). Single-H100 inference for 512³ volumes at ~30-90s/sample.

For 2D modalities (CXR, fundus): SDXL base + medical ControlNet + LoRA. Open licenses (verify per-LoRA).

For brain MR: Med-DDPM (MIT) or WDM-3D (MIT). Both single-A100, 256³ ceiling.

**Skip:** GenerateCT (non-commercial weights), RoentGen (research-only), MIMIC-trained anything for commercial deployment.

### 2. Public datasets — commercial-clean shortlist

The five-dataset bundle that's legally safe for commercial synthesis:

| Dataset | License | Modality / Size | Use |
|---|---|---|---|
| TotalSegmentator dataset | CC-BY 4.0 | 1,228 CT, 117 structures | Atlas conditioning for body CT (mandatory) |
| AMOS | CC-BY 4.0 | 500 CT + 100 MR, 15 organs | Multi-organ conditioning |
| BraTS 2023/24 | CC-BY 4.0 + DUA | ~5K multi-modal MR brain | Tumor conditioning |
| LIDC-IDRI | CC-BY 3.0 | 1,018 chest CTs, per-annotator nodules | Lung lesion + per-annotator schema fit |
| CAMELYON17 | CC-BY | Pathology WSI, lymph nodes | Pathology tile synthesis |
| BIMCV-COVID-19 (optional) | CC-BY 4.0 | Spanish CXR/CT | COVID-pattern conditioning |

**License-fatal list — do not use, even "just for training":**
CheXpert, MIMIC-CXR, MIMIC-IV, AbdomenCT-1K, ACDC, M&Ms, BACH, PANDA, SMPL/SMPL-X, most Tianchi/iFLYTEK challenge datasets.

### 3. Evaluation suite — six metrics + two on major releases

Single-metric eval is dangerous; the medical field has paid for that lesson. Run all six per generator release:

1. **FID-M** with RadDINO (CXR) or BiomedCLIP/Med3D (CT/MR) backbone
2. **Precision/Recall** in FID-M space — diagnoses precision vs coverage failures
3. **Real-vs-synth detector AUC** — target < 0.65
4. **Anatomical-parser pass rate** — TotalSegmentator runs on ≥95% of synth; organ volumes within 2σ of real
5. **Memorization NN-distance** — pixel + feature space. Hard reject below threshold
6. **Downstream TSTR with per-class CIs** — bootstrap mAP gap real-trained vs synth-trained on real test

At major version bumps:

7. **Radiologist Turing test** (4 readers × 200 images)
8. **Membership-inference AUC**

**Pre-data state:** metrics 1–5 are runnable today against public-dataset test splits. The four-gate pipeline (Gates 1 + 2 = downstream mAP on real) is unavailable until we accumulate in-house gold. Surrogate: foundation-model cross-agreement (Grounded-SAM 2 + MedSAM-2 IoU > 0.75) and public-dataset eval splits.

### 4. Regulatory — six hard rules baked into the pipeline

1. **Never substitute clinical validation** with synthetic. Validation = real, prospective, multi-site, demographically described.
2. **Memorization-audit every released model.** MIA + NN + extraction. Log results.
3. **Inherit-upward by default.** Synthetic data carries every restriction of source dataset until documented assessment says otherwise.
4. **Never synthesize across demographic boundaries.** Within-group augmentation only. Real data required for new demographic.
5. **Full provenance pixel-to-model.** Source datasets, synthesis algorithm version, model checkpoint, demographic tags, license tier — all tracked per generated image.
6. **Disclose synthetic data downstream.** Customers get a complete data sheet sufficient for their own regulatory submission.

Default jurisdiction posture: **PIPL-floor + GDPR-equivalence + HIPAA Safe Harbor.** Treat synthetic data from Chinese sources as in-scope for PIPL Art. 38 until proven anonymous. Maintain a separate Chinese tenant; do not commingle.

### 5. Backend — additive migration only

Our existing schema is well-aligned. Required additions (all backward-compatible):

- **2 new tables:** `synthetic_batches`, `synthetic_outcomes`, plus `training_runs` for composition tracking, plus `synth_spot_check_events` (append-only for reviewer decisions)
- **3 new columns:** `media.is_synthetic`, `media.synthetic_batch_id`, `proposed_labels.label_is_conditioning`, `proposed_labels.synthetic_batch_id`
- **1 new enum value:** `label_origin` adds `synthetic_conditioning`
- **2 new types:** `synth_batch_status`, `synth_conditioning_source`
- **1 new API router:** `api/synthetic.py` with 5 endpoints (`POST /v1/synthetic/batches`, `GET .../status`, `POST .../spot-check`, `GET .../audit`, `GET .../batches` list)

The four existing triggers (`enforce_task_integrity`, `block_append_only_mutation`, `enforce_for_uid_project_scope`, append-only on event logs) interact correctly with synthetic media when the generator worker sets `de_identified=TRUE, pixel_phi_status='clean'` at insert and leaves `frame_of_reference_uid=NULL`. No trigger changes.

---

## 12-week roadmap

**Weeks 1–3 — Schema + label oracles**
- Apply additive schema migration (11 steps, all backward-compatible)
- Add `RubricCreate/Read`-style Pydantic models for synthetic entities
- Stand up TotalSegmentator + MedSAM-2 + Grounded-SAM 2 as label oracle HTTP services (separate processes; each on its own GPU)
- Ingest the commercial-clean dataset bundle into MinIO
- Run pseudo-labeling on commercial-clean public corpora; route stratified samples through the annotation backend's gold-pool for QC

**Weeks 4–6 — First generation pipeline**
- Deploy MAISI inference behind a worker service consuming from Redis Stream `synth:generate`
- Implement verifier worker (Grounded-SAM 2 cross-check against conditioning mask)
- Implement memorization-check worker (FAISS index on RadDINO features over training set; NN-distance threshold)
- Generate first 500 synthetic CT volumes conditioned on TotalSegmentator atlas masks; full provenance row per image

**Weeks 7–9 — Evaluation harness**
- Implement metrics 1–5 (FID-M, Precision/Recall, detector AUC, anatomical parser, NN memorization) as standalone eval CLI
- Wire to `synthetic_outcomes` table; populate Gates 3 and 4 automatically
- Use foundation-model cross-agreement as surrogate for Gates 1 + 2 (no real labels yet)
- First end-to-end batch: generate → verify → memcheck → spot-check (manual, ~50 samples) → eval → admit/quarantine decision

**Weeks 10–12 — 2D pipeline + API surface**
- SDXL + medical ControlNet pipeline for CXR (using BIMCV + LIDC chest crops)
- PathLDM-style pipeline for pathology tiles (using CAMELYON17)
- Mount `api/synthetic.py` router; implement 5 endpoints
- Write `/v1/synthetic/batches/{id}/audit` JSON shape — must be sufficient for regulatory disclosure (the 14 audit-log items from regulatory report §"audit log minimum contents")

**What we cannot ship in 12 weeks on 1–2 H100s:**
- Training MAISI-class models from scratch (multi-node territory)
- Whole-slide pathology coherent generation
- General-purpose ultrasound synthesis
- High-resolution mammography (>1024×1024) diffusion
- DP-SGD-trained diffusion models with usable quality

---

## What unlocks at each data milestone

- **Pre-data (now):** atlas-conditioned generation, foundation-model labeling, public-dataset eval splits, surrogate gates 1 + 2
- **~100 in-house labels per project:** LoRA fine-tuning, per-class spot-check meaningful
- **~1,000 labels:** customer-specific scanner-style transfer, downstream TSTR statistically meaningful
- **~5,000 + held-out real test set:** real Gates 1 + 2 trustworthy, full eval suite
- **~10,000 labels:** synthetic shifts from training set to rare-class augmentation only

---

## Open decisions

1. **Verify MAISI weight license per-checkpoint.** Apache 2.0 code, NVAIE on weights — need to confirm which checkpoints are usable commercially without an NVAIE subscription.
2. **Hospital data partnerships in China.** The commercial-clean Chinese public-dataset surface area is small. Real competitive advantage requires partnered data; need a parallel partnerships workstream.
3. **DP-SGD vs aggressive auditing.** Both reports flag this as a grey-area choice. Recommended posture: non-DP + aggressive memorization auditing for v1, with DP available as customer-tier option later. Confirm.
4. **First modality to ship.** CT (MAISI is best-in-class) or CXR (more mature ecosystem)? Recommend CT given backend's 3D-volume awareness and the Chinese hospital CT scan volumes.
5. **Whether to put the eval CLI inside the backend repo or as a separate `synthetic/eval/` subfolder.** Recommend keeping it under `synthetic/` since the workers are async-orchestrated separately from the FastAPI app.

---

## Don't-do-this list (consolidated)

- Don't use MIMIC-CXR, CheXpert, AbdomenCT-1K, ACDC, M&Ms, BACH, PANDA in any commercial training path
- Don't synthesize cross-demographic minority data from majority-trained models
- Don't ship a generative model without a memorization audit
- Don't use synthetic data in any validation set
- Don't omit synthetic data from regulatory documentation
- Don't try 3D Gaussian Splatting or triplane diffusion for *generative* medical synthesis yet
- Don't train MAISI-class from scratch on 1–2 H100s; fine-tune instead
- Don't trust FID alone; don't trust radiologist Turing alone; don't trust downstream mAP alone
- Don't treat synthetic from Chinese patient data as freely exportable
- Don't assume a PCCP covers a change in synthesis method
