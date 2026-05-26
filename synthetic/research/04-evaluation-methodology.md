# Evaluating Synthetic Medical Images: A Practical Framework for Clinical Trustworthiness

The naive answer to "is this synthetic medical image good?" is FID. The honest answer is that FID is approximately useless on its own for medical imaging, and the field has been working out what to replace it with for the better part of three years.

---

## 1. Standard Generative Metrics, Adapted to Medical

**Why FID fails on medical.** FID (Heusel et al., 2017) compares two Gaussians fit to features extracted by an InceptionV3 trained on ImageNet. ImageNet features encode "dog vs. car" semantics, not "ground-glass opacity vs. consolidation." Kynkäänniemi et al. (2023) showed FID can move by hundreds of points based on shifts in ImageNet-class content irrelevant to medical fidelity. Two generators with identical clinical quality can produce FID scores differing by 30+ points.

**FID-M / domain-specific FID.** The 2024–2026 consensus is to swap the backbone:

- **RadDINO** (Pérez-García et al., MSR, 2024). DINOv2 trained on ~838k chest radiographs, no text supervision. Features cluster by pathology rather than by acquisition site. Use as FID backbone for any X-ray work.
- **BiomedCLIP** (Zhang et al., 2023, Microsoft). CLIP trained on 15M PubMed image–caption pairs. Broader modality coverage; weaker on any single modality than RadDINO.
- For CT/MRI: **Med3D** features (Chen et al., 2019) or **MedicalNet** 3D ResNets; **SuPreM** (Li et al., 2024) is the 2024 upgrade.

Call this **FID-M** (or RadFID, BiomedFID — naming is unsettled). Always report both standard FID and FID-M; the delta itself is informative.

**Precision–Recall for generative models.** Sajjadi et al. (2018) and Kynkäänniemi et al. (2019) decompose FID into two axes: precision (are generated samples on the real manifold?) and recall (does the generator cover the real manifold?). This is **strictly more useful than FID** for medical, because the failure modes are asymmetric — a generator that nails common findings but never produces rare pathology has high precision and low recall.

**KID and IS.** KID (Bińkowski et al., 2018) is FID with an unbiased estimator — use it when sample counts are small (<10k). IS is essentially dead for medical work.

**Recent perceptual metrics.** DreamSim (Fu et al., NeurIPS 2023) and LPIPS retrained on medical data have started appearing. Konz et al. (2024) and Woodland et al. (2024) both argue for a multi-metric panel rather than any single perceptual score.

---

## 2. Downstream-Task Evaluation — The Real Gold Standard

Everything in §1 is a proxy. The metric that matters is: **does training on this synthetic data make the downstream model better on a real held-out test set?** This is the "train on synthetic, test on real" (TSTR) paradigm, formalized for medical by Esteban et al. (2017) and now standard.

**The protocols you actually need:**

1. **TSTR baseline** — train detector exclusively on synthetic, evaluate on real held-out. The harshest test.
2. **Real-augmented (R+S) mixing curves** — train on `α · real + (1-α) · synth` for α ∈ {0, 0.25, 0.5, 0.75, 1.0}. A curve that's flat or rises monotonically with α means synthetic adds nothing. A curve with a peak in the middle (e.g., α=0.7) means synthetic is genuinely complementary.
3. **Real-upweighted mixing** — DA-Fusion (Trabucco et al., ICLR 2024) and Azizi et al. (2023) finding: real samples should be weighted ~3–10× synthetic ones in the loss. For medical specifically, Chambon et al. (RoentGen, 2022) and Ktena et al. (Nature Machine Intelligence 2024) both confirm this matters.
4. **Gap measurement** — `mAP(real-trained on real test) − mAP(synth-trained on real test)`. If <2 points, synthetic data is genuinely substitutable; if >10 points, it's a supplement only.

**Per-class breakdown is non-negotiable.** Aggregate mAP hides the two failures that matter most. Rare classes are (a) where synthetic has most potential upside and (b) where mode collapse hits first. Always report per-class mAP with confidence intervals (bootstrap, 1000 resamples). Ktena et al. demonstrated synthetic data improved worst-subgroup accuracy while leaving aggregate unchanged.

**Segmentation analogs.** Dice and HD95 substitute for mAP. HD95 catches "topology looks right but boundary is wrong" failures that Dice averages over.

---

## 3. The Radiologist Turing Test

**Protocol.** N radiologists, balanced shuffle of real and synthetic images, forced binary choice. Measure AUC vs. chance (0.5). AUC < 0.6 = radiologists cannot reliably distinguish; AUC > 0.7 = they can.

**Sample sizes.** Chambon et al. (RoentGen) used 4 radiologists × 100 images. Pinaya et al. (2022) used 2 × 100. The honest answer: ~4–6 readers × 150–200 images gives reasonable statistical power for a 0.6 vs 0.5 AUC discrimination at α=0.05; fewer is anecdote.

**The failure mode to understand.** Radiologists are exquisitely sensitive to acquisition artifacts: edge sharpening, noise texture, grid patterns, absence of normal scanner noise floor. **These cues let them discriminate without the discrimination being clinically meaningful.** A generator can fail the Turing test (AUC 0.75) while producing data that trains downstream models perfectly well.

This means: **the Turing test is necessary but not sufficient.** For training-data augmentation, downstream-task tests are more dispositive. For clinical-facing deployment (showing synthetic to a radiologist for training/QA), passing it is required.

When the Turing test is most informative: rare-pathology synthesis where you cannot easily get a downstream signal because you have no real test cases of the rare class.

---

## 4. Anatomical Plausibility Checks

The 2024 turn: from "evaluate pixel statistics" to "evaluate anatomical correctness via pretrained anatomy parsers."

- **TotalSegmentator** (Wasserthal et al., 2023, RSNA). Run on synthetic CTs: does it find the expected organs? Are organ volumes within physiological bounds? Are paired organs symmetric? Hu et al. (2024) operationalize this as an evaluation metric. **If TotalSegmentator can't parse the image, your synth has anatomical problems.**
- **For chest X-ray:** TorchXRayVision (Cohen et al.) classifier ensemble — run on synthetic; if confidence distribution shifts dramatically from real, synthetic is off-manifold.
- **Topology preservation:** connected-components analysis on segmentations. Two hearts, fragmented liver, disconnected aorta = automatic reject. Shockingly common with diffusion outputs at high CFG.
- **Symmetry checks** for paired organs. Compute left/right volume ratio distribution on real vs. synth.
- **Bone/air/soft-tissue HU ratios** for CT. Real CTs have specific tissue-fraction histograms; deviation indicates physics not learned. Pinaya et al. (2023) check this for brain MRI tissue fractions.
- **Diffusion classifier guidance** as a critic: Li et al. (2023, "Your Diffusion Model is Secretly a Zero-Shot Classifier").

This whole stack is "use foundation models as critics." Cheap, interpretable, catches failure modes FID-M misses entirely.

---

## 5. Memorization and Privacy Leakage

This is where medical diverges hardest from natural images, and **it must be a gate, not an afterthought**.

**The evidence.** Carlini et al. (2023, "Extracting Training Data from Diffusion Models") showed Stable Diffusion memorizes ~100 training images verbatim. Somepalli et al. (2023) showed near-copies are widespread, especially for under-represented samples. Dar et al. (2024) demonstrated the same on medical specifically — **memorization correlates with training-set frequency, which means rare-disease synthetics — the ones you most want — are the most likely to be memorized.**

**Detection protocol:**

1. **Pixel-space NN search:** for each generated image, find top-k closest training images by L2 / SSIM. Flag if min distance below a threshold calibrated on a held-out real–real comparison.
2. **Feature-space NN:** repeat in RadDINO / BiomedCLIP feature space. Catches semantic memorization that pixel-space misses.
3. **Copy-detection metric:** SSCD score (Pizzi et al., 2022) or medical adaptations.
4. **Membership inference (MIA):** train a classifier to predict whether an image was in the training set. If MIA-AUC > 0.6, you have a privacy problem. Adapt Chen et al. (2024) for medical.

**Mitigations.** DP-SGD for diffusion (Dockhorn et al., 2023) provides formal guarantees but costs ~3–10 FID points. Practical pipeline: train without DP, run the four detection checks, **reject any synthetic sample whose NN distance is below threshold before it enters the training pool.** "De-Identification by Rejection."

---

## 6. Distribution Shift Between Synthetic and Real

**The detector test (the single most underused metric).** Train a binary classifier real-vs-synth on held-out split. AUC > 0.55 = distributions are detectably different. AUC > 0.65 = gap large enough to bias downstream training. AUC ≈ 0.5 = genuinely indistinguishable. "Classifier Two-Sample Test" (Lopez-Paz & Oquab, 2017).

**Conditional checks.** Per-class statistics: synthetic bbox area distribution vs. real, synthetic class-conditional intensity histograms vs. real, synthetic lesion-location heatmaps vs. real.

**Diversity collapse.** Compute effective rank of feature-covariance matrix on synthetic vs. real (Roy & Vetterli, 2007). If synthetic effective rank <70% of real, collapse, regardless of FID. Vendrow et al. (2024) and Trabucco et al. (DA-Fusion) both highlight this.

---

## 7. The "No Ground Truth" Problem in Pre-Data State

Before in-house gold labels, most of §2 is unavailable. What you can do:

1. **Public-dataset proxy ground truth.** Use test split of MIMIC-CXR, CheXpert, BraTS, LIDC as downstream-eval target. Results are directional, not absolute.
2. **Ensemble agreement among foundation models** as soft label. For chest X-ray: agreement among TorchXRayVision ensemble, RadDINO-classifier, BiomedCLIP zero-shot. High agreement on real, lower on synthetic = distribution drift signal.
3. **Cheap human review** for §3 (Turing) and §4 (plausibility). 100-sample radiologist spot-check ≈ 3–4 hours, $1.5k–$3k from moonlighting radiologist. Budget monthly.
4. **Bootstrap milestones.** ~500 in-house labels: per-class spot-checks. ~2,000: meaningful downstream-eval. ~5,000 + held-out real test set: §2-proper territory.

---

## 8. Evaluating the Four-Gate Pipeline

The platform's proposed gates:

> 1. Held-out real mAP ≥ baseline +1
> 2. No per-class real mAP drops > 2
> 3. ≥90% spot-check on 100 random synthetic samples
> 4. Generated-set CLIP-embedding diversity ≥ X% of real-set spread

**Honest assessment:**

- **Gate 1 (mAP +1)** — directionally right but underspecified. With small test sets, ±1 mAP can be noise. Require: improvement statistically significant at α=0.05 by paired bootstrap.
- **Gate 2 (no per-class drop > 2)** — the most important gate. Strengthen: require with CIs.
- **Gate 3 (≥90% spot-check on 100)** — 100 gives a CI of ±6%. Better: 200 samples, target ≥85% with CI excluding 80%. Specify *what* the spot-check evaluates — anatomical plausibility, label-image consistency, artifact-free should be scored separately.
- **Gate 4 (CLIP-embedding diversity ≥ X%)** — right idea, wrong feature space. CLIP is not right backbone for medical; swap to RadDINO/BiomedCLIP. Measure diversity by effective rank or coverage (Naeem et al., 2020) rather than spread/variance.

**What's missing, in priority order:**

- **Memorization gate** — NN-distance threshold for both pixel and feature space. Hard reject, not soft score.
- **Detector-test gate** — real-vs-synth classifier AUC < 0.65.
- **Anatomical-parser gate** — TotalSegmentator (or analog) successfully parses ≥95%; volume distributions within 2σ of real.
- **Distribution-conditional gate** — per-class bbox/lesion-size KS-test p > 0.05.
- **Radiologist Turing test** — required at major version bumps (expensive), but required.

---

## 9. Recent Medical-Specific Eval Papers (2024–2026)

- **Woodland et al., 2024 ("Evaluating the Quality of Brain MRI Generators")** — argues explicitly against single-metric eval.
- **Dar et al., 2024** — memorization in 3D medical diffusion.
- **Ktena et al., Nature Machine Intelligence 2024** — best demonstration of synthetic-helps-rare-subgroups.
- **Pérez-García et al., 2024 (RadDINO)** — de facto feature extractor for chest X-ray FID-M.
- **Hu et al., 2024 ("Anatomically Controllable Medical Image Generation")** — TotalSegmentator-as-critic operationalized.
- **Chambon et al., 2022 (RoentGen)** — established the protocol pattern: FID + radiologist + downstream classifier.
- **Pinaya et al., 2023** — brain MRI latent diffusion with anatomical eval.
- **Konz et al., 2024 (RadEdit)** — stress-testing biomedical models via diffusion edits.
- **MIDL 2024–2025 synthetic-data tracks** — explicit challenges for evaluating clinical utility.

---

## Recommended Evaluation Suite for v1

Six metrics, cheapest first, gold-standard last. Run all on every generator release.

1. **FID-M (RadDINO or BiomedCLIP backbone)** — sanity check; minutes. Don't trust absolute number, trust deltas.
2. **Precision/Recall in FID-M space** — diagnoses precision vs. coverage failures FID hides.
3. **Real-vs-synth detector AUC** — single most informative cheap number. Target < 0.65.
4. **Anatomical-parser pass rate** — TotalSegmentator/TorchXRayVision-equivalent runs successfully; organ volumes within 2σ of real distribution.
5. **Memorization NN-distance** — pixel + feature space. Hard reject below threshold.
6. **Downstream TSTR/R+S mixing curve** — only metric that directly answers "should we train on this." Per-class breakdown, bootstrap CIs.

At every major version bump, two more:

7. **Radiologist Turing test** (4 readers × 200 images).
8. **Membership-inference AUC** on held-out training/non-training split.

---

## The Pre-Data Eval Plan

- **Now (zero in-house labels):** metrics 1, 2, 3, 4, 5 runnable today on public-dataset-trained generators evaluated against public-dataset test splits. Add foundation-model ensemble-agreement as soft downstream proxy.
- **At ~500 in-house labels:** per-class spot-check (Gate 3, strengthened) meaningful. Pay for radiologist Turing.
- **At ~2,000 in-house labels:** downstream TSTR statistically meaningful for common classes. Bootstrap CIs.
- **At ~5,000 + held-out test set:** full §2 protocol with per-class CIs. Gate 1 and Gate 2 trustworthy.
- **At first model deployment:** add MIA. Until a real trained model is exposed, MIA is theoretical.

---

## Acceptance Thresholds for Medical

- **FID-M:** no absolute threshold; relative improvement-only, ceiling at FID-M between two random splits of real data (the "irreducible" floor).
- **Detector AUC:** < 0.65 to enter training pool; < 0.55 for unsupervised use.
- **TotalSegmentator parse rate:** ≥ 95%.
- **NN distance:** no synthetic sample within 5th-percentile of real–real NN distance distribution.
- **Downstream mAP:** baseline + 1, with paired-bootstrap p < 0.05.
- **Per-class mAP:** no class drop > 2 with bootstrap CI excluding 0.
- **Radiologist Turing AUC:** < 0.65 for training-data use; < 0.55 for clinical-facing use.
- **CLIP/RadDINO diversity (effective rank):** ≥ 70% of real-set effective rank.

---

## Three "Looks Good But Is Fooling You" Failure Modes

1. **FID-M drops and you celebrate, but it's because the generator has collapsed onto the easy modes.** Aggregate FID falls because dense regions are nailed; tails (rare disease) are gone. Caught by: precision/recall split (recall plummets), per-class downstream eval, effective-rank check.

2. **Radiologists fail the Turing test (AUC 0.52) and you ship — but the synthetic data is partly memorized training samples that happen to be realistic because they're real.** Radiologists can't distinguish because there's nothing to distinguish; you've leaked PHI. Caught by: NN-distance memorization gate, MIA. The Turing test alone is dangerous without the memorization check beside it.

3. **Downstream mAP goes up by +2 with synthetic data, but only because synthetic samples are easier than the real test set, and the model has been distilled into a narrower decision boundary matching the public test split.** Real-world overfit-to-eval. Caught by: out-of-distribution / multi-site test sets, per-class breakdown showing gains concentrated in classes whose synthetic resembles the test split, detector-AUC test.

The unifying lesson: **no single metric is safe alone.** Eight metrics catch eight different lies.
