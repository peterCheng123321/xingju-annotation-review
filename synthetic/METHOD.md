# A Method for Generating High-Quality Synthetic Medical Imaging Data

This document proposes a **method** — a specific composition of five techniques that, when used together, yields synthetic medical data with properties that off-the-shelf diffusion does not give you. It is not a pipeline. It does not specify queues, workers, schemas, or APIs. Those are downstream of the method.

The properties the method targets, in priority order:

1. **Labels are correct by construction**, not by post-hoc model inference.
2. **Memorization risk is bounded** by a hard rejection step, not by hope.
3. **Distribution coverage is intentional** — variation is controlled, not random.
4. **Pathology is disentangled from anatomy** — the model treats "lesion" as a manipulable object, not a texture.
5. **Downstream models learn semantics, not artifacts** — the data does not contain shortcuts.

Each property maps to a step. The novelty is not in any single step (each has prior art); it is in the **composition**.

---

## Step 1 — Anatomy-first mask conditioning

**What it does.** Start with a segmentation mask (either from a real labeled image, an anatomical atlas, or a controlled deformation of either). Use the mask as a hard conditioning signal for the diffusion model. The model fills in plausible image content; the mask remains the label.

**Why it's high-leverage.** Labels do not need to be inferred from the generated image. The mask was the input; the synthetic image was generated to match it. The (image, label) pair is correct by construction. This is the cleanest possible answer to the question "how do you trust the label on a synthetic sample."

**Concrete technique.**
- For CT 3D: MAISI's mask-to-image stage (Guo et al., arXiv:2409.11169, 2024). The mask comes from TotalSegmentator (Wasserthal et al., Radiology AI 2023, arXiv:2208.05868) run on a real image, or from controlled deformation of an atlas.
- For 2D CXR / fundus / pathology tiles: ControlNet (Zhang et al., ICCV 2023, arXiv:2302.05543) on SDXL or Flux, conditioned on segmentation mask.
- For brain MR: BrainSPADE3D in MONAI Generative (Pinaya et al., arXiv:2307.15208).

**Failure mode if skipped.** Pure text-conditioned generation produces images whose labels must be inferred by another model (e.g., Grounded-SAM run after generation). Label errors compound — you get a synthetic dataset where ~5–15% of labels are wrong in subtle, model-correlated ways. Training on these biases the downstream detector in exactly the direction of the labeling model's blind spots.

**Source of the mask matters.** Three options, in increasing risk of distribution mismatch:
- **Real-image mask (from a real labeled image you control).** Best fidelity; mask reflects real anatomy.
- **Atlas-derived mask (from TotalSegmentator output on an unlabeled real image).** No human label needed; mask is foundation-model output. Inherits the foundation model's failure modes (poor on pathological anatomy, pediatric, post-surgical) — see "boundary drift" in `research/02-bootstrap-without-data.md`.
- **Synthetically deformed mask (atlas + procedural variation).** Maximum diversity; lowest realism. Used only when real-mask variety is exhausted.

---

## Step 2 — Cross-model verification

**What it does.** After generation, run the synthetic image through N independent foundation models that should detect the conditioned anatomy. Measure cross-model IoU against the conditioning mask. Accept only if all N models agree above a threshold.

**Why it's high-leverage.** If the generator produced an image that doesn't actually contain what the mask says it contains, this catches it. If two independently-trained foundation models both segment the same region as a lesion, that region is almost certainly a lesion in the generated image. Cross-model agreement is a stronger trust signal than any single model's confidence.

**Concrete technique.**
- For CT/MR: TotalSegmentator + MedSAM 2 (Ma et al., Nature Communications 2024) + nnU-Net (Isensee et al., Nature Methods 2021).
- For CXR: TorchXRayVision ensemble + RadDINO classifier (Pérez-García et al., MSR 2024) + BiomedCLIP zero-shot.
- Threshold: mean cross-model IoU > 0.75 for organs, > 0.65 for lesions, > 0.80 for high-stakes structures (cardiac chambers, brain tumor regions).

**Failure mode if skipped.** Generation failures slip through. Even mask-conditioned diffusion can produce images where the mask region contains *generic tissue* rather than the conditioned anatomy — especially at high classifier-free-guidance scales or under distribution shift in conditioning. Without verification you only notice this after training a downstream model and seeing accuracy collapse on the affected class.

**This is also a noise filter for upstream errors.** If Step 1 used an atlas-derived (foundation-model) mask, Step 2 catches the cases where the foundation model itself was wrong — the synthetic image will fail verification because the mask never matched real anatomy in the first place.

---

## Step 3 — Memorization rejection

**What it does.** Before any synthetic image enters the training pool, search the original training set for near-neighbors in both pixel and feature space. Hard-reject any synthetic sample whose nearest training neighbor is closer than a threshold calibrated on real–real distances.

**Why it's high-leverage.** Diffusion models memorize. This is documented for natural images (Carlini et al., USENIX 2023; Somepalli et al., CVPR 2023) and specifically for medical (Dar et al. 2024 on 3D latent diffusion; Akbar et al. 2024 on CheXpert-trained GANs; Packhäuser et al., IEEE TMI 2022 on CXR re-identification). Memorization correlates with training-set frequency — meaning the rare-disease samples we most want synthetic data for are the most likely to be memorized verbatim. Without this step:
- Privacy: memorized synthetics are leaked patient data with extra steps. Under EDPB Opinion 28/2024 and PIPL Art. 73, a memorizing model is itself a record containing personal data.
- Diversity: memorized samples don't add training signal. They're real images relabeled as synthetic, contributing zero to model generalization.

**Concrete technique.**
- Build a FAISS index over the training set in both pixel embedding space (low-dim PCA of grayscale-normalized pixels) and feature embedding space (RadDINO for CXR, MedicalNet/Med3D for CT/MR, UNI for pathology).
- For each generated sample, query top-k. Compute the minimum distance.
- Calibrate the rejection threshold on a held-out *real-real* nearest-neighbor distribution: reject if the synthetic's NN distance is below the 5th percentile of that distribution.
- Adapt the SSCD copy-detection score (Pizzi et al., 2022) for the medical domain.

**Failure mode if skipped.** Two failure modes you only catch in adversarial review:
- A small fraction (typically 0.1%–2%) of synthetic samples are near-replicas of training images. They look novel to casual inspection but show up under NN search.
- Membership-inference attacks succeed with AUC > 0.6 against your generator, which is reportable under EU AI Act and a likely deal-breaker in customer due diligence.

**This step doubles as a diversity gate.** A generator collapsing onto easy modes produces synthetics that cluster near a small subset of training images. The same NN distribution that catches memorization also catches collapse.

---

## Step 4 — Realistic-variation sampling

**What it does.** Sample the conditioning across clinically meaningful axes of variation, not random noise in latent space. Each generated sample is parameterized by *(anatomical mask, scanner protocol, demographic context, pathology state)* — and the sampling distribution of those parameters is matched to the target deployment distribution, not the training distribution.

**Why it's high-leverage.** Diffusion models are very good at interpolating within the training distribution and very bad at extrapolating outside it. Random sampling in latent space produces a synthetic set that *looks like the training set* — same scanner distribution, same demographic distribution, same protocol distribution. If your deployment target differs from the training source (different hospitals, different scanners, different patient populations — typical for Chinese-hospital deployment of models trained on Western public data), random-sampled synthetic data does not bridge the domain gap; it just produces more of the same domain.

**Concrete technique.**
- **Mask variation.** Apply controlled deformation to the conditioning mask: organ-size scaling within physiological bounds (typically ±15% volume), translation within anatomically plausible offsets, mirroring along bilateral-symmetry axes when valid.
- **Scanner-protocol variation.** Condition the generator on explicit metadata tokens for kVp, mA, contrast phase, slice thickness, reconstruction kernel (CT); or sequence type, TR, TE, field strength (MR). Sample these from the *target distribution*, not the *training distribution*.
- **Demographic variation.** Where the generator supports it (text-conditioned or token-conditioned), sample patient age, sex, body habitus from the target distribution. **Critical guardrail (regulatory and statistical):** never synthesize across demographic boundaries from majority-trained models. Sample variation *within* demographics the model has seen, never *across*. See `research/05-regulatory-privacy.md` §7.
- **Pathology-state variation.** See Step 5.

**Failure mode if skipped.** The downstream-task evaluation looks fine on the held-out test set drawn from the training distribution, but the deployed model fails when it sees a different scanner. The synthetic data did not buy you what you thought it did. This is the most common silent failure of synthetic-data programs.

**The variation distribution is itself a design artifact** — and it should be a calibrated, queryable specification, not a hidden hyperparameter. Treat it as data: which generator version sampled which distribution, for which deployment target.

---

## Step 5 — Counterfactual pairing

**What it does.** Generate paired samples that differ only in the property of interest. *(Image-A: anatomy X with pathology P. Image-B: identical anatomy X without pathology P.)* This forces the generator to treat the pathology as a manipulable, removable object rather than a texture entangled with the rest of the image.

**Why it's high-leverage.** A downstream detector trained on independently-generated "with-disease" and "without-disease" samples learns whatever cue most reliably separates the two — and that cue may be *anatomy*, *demographics*, *scanner artifact*, or any other correlated property of the training set, not the disease itself. The classic "Husky vs Wolf" shortcut problem in medical (Geirhos et al., Nature Machine Intelligence 2020 on shortcut learning; DeGrave et al., Nature Machine Intelligence 2021 on COVID-CXR shortcuts). Counterfactual pairs eliminate the shortcut because the paired samples differ *only* in the property of interest.

**Concrete technique.**
- **Mask-level counterfactual:** generate one image with a lesion mask present in the conditioning, and a paired image with the lesion mask absent (replaced with surrounding tissue class), all other conditioning held fixed. The pair is forced through the generator with the same noise seed for maximum fidelity.
- **For diffusion specifically:** counterfactual diffusion frameworks (Sanchez/Tsaftaris group, MICCAI 2024 — "Diffusion Causal Models for Counterfactual Estimation") generate (factual, counterfactual) pairs that share a noise prior, producing image pairs that are clinically interpretable as "same patient with vs without."
- **BiomedJourney** (Microsoft, 2024, arXiv:2310.10765) — counterfactual CXR generation; demonstrates the pattern, weights are research-only but the approach reproduces.
- **For mask-conditioned pipelines:** the mask itself is the natural counterfactual axis. Generate with lesion-mask, then re-generate with lesion-mask removed (using the surrounding tissue's class). Pair them.

**Failure mode if skipped.** Models trained on uncorrelated "diseased" and "healthy" synthetic sets learn whatever correlated property happens to differ between the two pools — frequently the generator's stylistic signature, scanner protocol bias, or patient-demographic bias. This is the failure mode that produces SaMD that performs at AUC 0.95 on its developer's test set and fails to clear external validation at the regulator.

---

## How the five steps compose

Steps 1–5 are not independent quality dimensions you can pick from. They are a *composition*, and the value comes from running them in sequence:

```
Real or atlas mask + DICOM/protocol metadata
       │
       ▼
(Step 1) Mask-conditioned diffusion → synthetic image
       │
       ▼
(Step 2) Foundation-model ensemble re-segments → cross-IoU vs mask
       │      │
       │      └── if disagreement → drop sample
       ▼
(Step 3) NN search vs training set, pixel + feature
       │      │
       │      └── if too close → drop sample (memorization)
       ▼
(Step 4) Verify variation against target-distribution sampling spec
       │      │
       │      └── if over-represented bucket full → drop sample (coverage)
       ▼
(Step 5) Pair with counterfactual (different pathology state, same anatomy)
       │
       ▼
(image, label, counterfactual_partner, metadata, generator_version)
   accepted into synthetic training pool
```

Each step *can reject the sample*. The yield will be low — a generator producing 100 samples may yield 30–50 admitted to the training pool after all five filters. **That is the correct yield**, not a problem. A high-yield pipeline means the filters aren't filtering.

---

## What "high quality" means, operationalized

The method targets six measurable properties. Each property has a measurement and an acceptance threshold; full details in `research/04-evaluation-methodology.md`:

| Property | Measurement | Acceptance |
|---|---|---|
| Label correctness | Step 2 cross-model IoU vs conditioning mask | ≥ 0.75 organs, ≥ 0.65 lesions |
| Memorization-free | NN distance percentile vs real-real distribution | ≥ 5th percentile |
| Coverage | Effective rank in RadDINO/Med3D feature space, vs real-set | ≥ 70% of real-set rank |
| Indistinguishability | Real-vs-synth classifier AUC | < 0.65 for training, < 0.55 for unsupervised |
| Anatomical plausibility | TotalSegmentator (or analog) parses successfully | ≥ 95% parse rate; organ volumes within 2σ of real |
| Downstream utility | TSTR mAP vs real-trained baseline, per-class with bootstrap CIs | ≥ baseline +1; no per-class drop > 2 |

**No single metric is sufficient.** Each catches a different lie (see `research/04-evaluation-methodology.md` §"Three looks-good-but-is-fooling-you failure modes"). The method requires all six.

---

## How the synthetic data should be used downstream

Quality of the synthetic set is necessary but not sufficient; how the trainer consumes it matters as much. Three rules drawn directly from the synthesis literature:

- **Mix, don't replace.** Per the model-collapse work (Shumailov et al., Nature 2024; Strong Model Collapse, ICLR 2025): synthetic data should mix with real, never replace it. Practical ratio: ≤70% synthetic by count.
- **Real up-weighted in the loss.** Per Golden-Ratio Weighting Prevents Model Collapse (arXiv:2502.18049, 2025) and Azizi et al., 2023: weight real samples 1.5–2× synthetic samples in the loss. Naive 1:1 mixing is dominated.
- **A frozen, real-only evaluation anchor.** No synthetic ever touches the held-out evaluation set. If aggregate or per-class mAP regresses on the frozen real set after a synthetic batch is added, the batch is rejected. This is the only honest signal that the synthetic data is helping.

---

## What this method is not

To be clear about scope:

- **Not a generation pipeline.** Steps 1–5 are an algorithmic recipe. Wrapping them in queues, workers, APIs, and audit logs is downstream engineering.
- **Not a particular model.** MAISI, ControlNet-SDXL, BrainSPADE3D, PathLDM all instantiate Step 1. The method is generator-agnostic.
- **Not a substitute for real data.** Synthetic data complements real data; it does not replace clinical validation, real eval sets, or human-labeled gold.
- **Not a one-time pass.** Each step has parameters that must be calibrated per-modality and per-project. The method specifies *what to compute*; the thresholds are project-specific.
- **Not a regulatory exemption.** Synthetic data carries inherited regulatory obligations (see `research/05-regulatory-privacy.md` §"Six hard rules").

---

## The minimal experiment that validates the method

Before scaling, a small experiment can demonstrate the method's value. Two H100-days, one modality (CT, since MAISI is the most mature open generator):

1. Pick a single task with public commercial-clean data: liver segmentation on TotalSegmentator-clean abdominal CT.
2. Train a baseline detector on N real labels (~500). Record per-class Dice + HD95.
3. Run the five-step method to generate ~5K synthetic labeled volumes targeting the same task.
4. Train an identical detector on (real + synthetic) with golden-ratio weighting.
5. Compare on a held-out real test set with bootstrap CIs.

Success criteria: improved mAP / Dice + reduced HD95 on at least one rare anatomical class, no regression on common ones, memorization NN-distance distribution indistinguishable from real-real baseline.

If this experiment passes, the method earns its place. If it doesn't, the method needs to be revised before any pipeline work begins.

---

### Anchor references

- **Step 1:** Wasserthal et al., Radiology AI 2023 (TotalSegmentator); Guo et al., arXiv:2409.11169 (MAISI); Zhang et al., ICCV 2023 (ControlNet); Pinaya et al., arXiv:2307.15208 (MONAI generative).
- **Step 2:** Ma et al., Nature Communications 2024 (MedSAM); Isensee et al., Nature Methods 2021 (nnU-Net); Pérez-García et al., MSR 2024 (RadDINO); Hu et al., 2024 (TotalSegmentator-as-critic).
- **Step 3:** Carlini et al., USENIX 2023; Somepalli et al., CVPR 2023; Dar et al. 2024 (3D medical memorization); Akbar et al. 2024; Packhäuser et al., IEEE TMI 2022; Pizzi et al. 2022 (SSCD).
- **Step 4:** REMEDIS (Azizi et al., Nat BME 2023); domain-shift mitigation literature; demographic-bias literature (Ktena et al., Nat Med 2024; DeGrave et al., Nat Mach Intell 2021).
- **Step 5:** Sanchez/Tsaftaris counterfactual diffusion (MICCAI 2024); Geirhos et al., Nat Mach Intell 2020 (shortcut learning); DeGrave et al., Nat Mach Intell 2021 (COVID-CXR shortcuts); BiomedJourney (Microsoft, arXiv:2310.10765).
- **Composition / mixing:** Shumailov et al., Nature 2024 (model collapse); Strong Model Collapse, ICLR 2025; Golden-Ratio Weighting (arXiv:2502.18049, 2025).
