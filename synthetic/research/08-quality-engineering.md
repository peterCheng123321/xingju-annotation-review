# The Operational Science of Synthetic Medical Data: Engineering Loops Above the Generator

Synthetic-data quality is not a single number you compute on a generator's output; it is a *pipeline property*. The naive workflow — train a diffusion model, sample N images, measure FID, ship — produces data that fails downstream in ways FID cannot see. The non-naive workflow runs every sample through a graph of selection, rejection, attribution, mixing, and feedback steps whose joint output is what trains the downstream model. `04-evaluation-methodology.md` covered the *measurement* side of that graph. This report covers the *engineering* side: how to actually run the loops that produce data worth measuring, with concrete primitives, numeric thresholds, and the failure modes that get you fired. It expands `METHOD.md` steps 3, 4, and 5, and adds the model-collapse / mixture-ratio layer that the method document deliberately leaves under-specified.

---

## 1. Counterfactual and Causal Synthesis — The Highest-Value, Hardest-to-Get-Right Samples

A counterfactual pair is *(image-A: anatomy X with pathology P; image-B: identical anatomy X without pathology P)*. One pair carries more downstream training signal than ten independent same-class samples, because it eliminates everything except the property you want the model to learn. This is also the synthetic-data product that is hardest to produce honestly — every shortcut the generator can take, it will take.

**The causal-modeling lineage.** Pawlowski, Castro and Glocker's *Deep Structural Causal Models for Tractable Counterfactual Inference* (arXiv:2006.06485, NeurIPS 2020; code at `github.com/biomedia-mira/deepscm`) is the foundational paper: normalising-flow-based SCMs that climb all three rungs of Pearl's ladder (association → intervention → counterfactual) on brain MRI. The Tsaftaris-group follow-ups — Sanchez & Tsaftaris, *Diffusion Causal Models for Counterfactual Estimation* (PMLR 2022, arXiv:2202.10166); Sanchez et al., *What is Healthy? Generative Counterfactual Diffusion for Lesion Localization* (DGM4MICCAI 2022); De Sousa Ribeiro et al., *High Fidelity Image Counterfactuals with Probabilistic Causal Models* (ICML 2023) — replace flows with diffusion priors and become the modern reference implementation. PRISM (arXiv:2503.00196, 2025), Latent Drifting (arXiv:2412.20651, 2024), Causal-Adapter (arXiv:2509.24798, 2025), and the Stanford 3D-brain-MRI latent SCM (DGM4MICCAI 2025) extend this to 3D and to text-guided control.

**BBDM for counterfactual MR.** Brownian-Bridge Diffusion Models (Li et al., 2023, arXiv:2305.07895) parameterize image-to-image translation as a Brownian bridge between two endpoints, which is structurally what a counterfactual is. Prob-BBDM (Comp. Med. Imag. Graphics 2026) reports 88.46% SSIM / 26.09 dB PSNR on MR-sequence translation; Spherical BBDM (arXiv:2509.08442) generates factual/counterfactual cortical-thickness trajectories. BBDM is the right inductive bias for counterfactual MR: an endpoint-anchored stochastic process forces the model to produce a sample lying *between* the two distributions rather than independently sampled from one of them.

**The dominant failure mode: attribute amplification.** De Sousa Ribeiro et al. *Mitigating Attribute Amplification in Counterfactual Image Generation* (arXiv:2403.09422, MICCAI 2024) is the paper everyone building a counterfactual pipeline must read. When you intervene on "sex" in a CXR counterfactual, hard-label fine-tuning amplifies other correlated attributes — a "male version" of a slightly diseased female CXR becomes a *very* diseased male CXR, because the label-flip pushes the generator to over-commit. Their fix (soft counterfactual fine-tuning, with soft labels from attribute predictors) cuts amplification substantially. Without it, your "counterfactual pair" is a confound machine.

**Other failure modes.** (a) *Anatomical bleed-through* — pathology added but the surrounding tissue subtly changes; caught by paired-pixel SSIM in non-lesion ROIs, target ≥0.95. (b) *Entangled confounders* — generator uses lesion presence as a shortcut to also change scanner texture; caught by training a 2-class classifier (factual vs counterfactual) on the *background* with the lesion ROI masked; AUC should be ≤0.55. (c) *Identity drift* — paired images differ in anatomy outside the manipulated structure; caught by TotalSegmentator IoU on non-target organs, target ≥0.97.

**This is the version we adopt.** A diffusion-causal generator (Diff-SCM / De Sousa Ribeiro lineage) with soft-counterfactual fine-tuning, shared noise prior between the factual and counterfactual samples, and the three failure-mode gates above run on every pair before the pair is admitted. Pairs are stored *as pairs* in the schema (extend `synthetic_batches` with a `counterfactual_partner_id` on the `media` row, analogous to METHOD.md Step 5). Singletons that lose their partner to a rejection are themselves quarantined, not orphaned into the training pool.

---

## 2. Memorization, Privacy Attacks, and Defenses — At Operational Depth

`04-evaluation-methodology.md` §5 introduced this gate. This section is the engineering of it: which detector at which threshold, which defense at which cost, when to use which.

**The attack surface, sized.** Carlini et al., *Extracting Training Data from Diffusion Models* (USENIX Security 2023, arXiv:2301.13188) extracted >1,000 verbatim training images from Stable Diffusion v1.4; Somepalli et al., *Diffusion Art or Digital Forgery?* (CVPR 2023) and *Understanding and Mitigating Copying* (NeurIPS 2023, arXiv:2305.20086) showed near-copies are prevalent and correlated with caption-text duplication. The crucial medical replication: Dar et al., *Investigating Data Memorization in 3D Latent Diffusion Models* (DGM4MICCAI 2024, arXiv:2307.01148) and its Nature Biomedical Engineering 2025 follow-up *Unconditional Latent Diffusion Models Memorize Patient Imaging Data* (arXiv:2402.01054) on photon-counting coronary CTA and knee MR — memorization rises with overtraining, falls with augmentation, and rare samples memorize first. Packhäuser et al. (Sci Rep 2022) and the X-ray-Recognition contrastive work (arXiv:2305.00149) show CXRs are biometrically identifiable, so a memorized CXR is PHI in the regulatory sense.

**MIA, for medical specifically.** Duan et al. (ICML 2023), *Are Diffusion Models Vulnerable to Membership Inference Attacks?* (SecMI, code at `github.com/jinhaoduan/SecMI`) and the 2024–2025 medical-specific extensions — *Frequency-Calibrated MIA on Medical Image Diffusion Models* (arXiv:2506.14919, SpringerLink 2025) and *Noise as a Probe* (arXiv:2601.21628) — provide the threat-model floor. Operational rule: MIA-AUC > 0.6 is a publishable privacy breach. Run MIA *once per major generator version* using a held-out non-member set of ≥1k images.

**Data attribution as forensics.** TRAK (Park et al., ICML 2023) and its diffusion adaptation D-TRAK (Zheng et al., ICLR 2024, arXiv:2311.00500; code at `github.com/sail-sg/D-TRAK`) approximate per-sample influence via NTK-flavored Jacobian compression; Concept-TRAK (arXiv:2507.06547) and *Diffusion Attribution Score* (arXiv:2410.18639, ICLR 2025) extend it. *Influence Functions for Scalable Data Attribution in Diffusion Models* (arXiv:2410.13850) closes the practical gap on cost. Datamodels (Ilyas, Park, Engstrom, Leclerc, Madry, ICML 2022, arXiv:2202.00622) is the conceptual ancestor — train counterfactual subsets, fit a linear predictor of model behavior from inclusion vector. **Operational use:** after a memorization hit, D-TRAK tells you *which* training images caused it. If 1–3 training images dominate the attribution mass for a memorized output, drop those from the training set and retrain that shard rather than rejecting at sample-time. If attribution is diffuse, the memorization is a generalization-style failure and rejection is the right call.

**Retrieval-based detection: the production primitive.** Build a FAISS index (IVF-PQ at >1M scale, flat at <100k) over the training set in two embedding spaces. Pixel-PCA at 256-d catches verbatim copies; RadDINO 768-d (or UNI for pathology, MedicalNet/Med3D for CT volumes) catches semantic copies. For each generated sample, query top-5; reject if min cosine distance is below the 5th-percentile of the *real-real* held-out NN distance. **Concrete cosine thresholds we have actually seen work** in CXR pipelines: RadDINO-cosine ≥ 0.97 → reject; 0.93–0.97 → human review; <0.93 → accept (these are dataset-specific; recalibrate per modality from the real-real distribution rather than copying the numbers). SSCD (Pizzi et al., 2022) score >0.5 is the natural-image red line; medical-adapted SSCD should reject at the same threshold once you've trained the head on medical pairs.

**Defenses, with their costs.** This is the table the field rarely puts in one place:

| Defense | Mechanism | FID-M cost | Privacy guarantee | Practical use |
|---|---|---|---|---|
| Naive rejection (NN+SSCD) | post-hoc filter | 0 (rejected samples don't ship) | empirical, no formal ε | default; cheap |
| Caption / condition randomization (Somepalli 2023) | training-time dedup of conditioning | 0–2 | empirical | always-on, free |
| Training-set dedup (RadDINO @ τ=0.95) | training-time | 0–1 | empirical | always-on |
| DP-SGD on latent DM (Ghalebikesabi et al. 2023, arXiv:2302.13861) | per-sample-clipped noisy gradients | ~10–25 FID at ε=10 w/ public pretraining; >50 without | (ε, δ)-DP | when you need to *share* a generator |
| DPDM (Dockhorn et al., TMLR 2023, arXiv:2210.09929) | DP-SGD + noise multiplicity | ~3–8 FID on CIFAR at ε=10 | (ε, δ)-DP | small datasets |
| DP-LDM (arXiv:2305.15759) | DP fine-tune of latent diffusion | 5–15 FID degradation at ε=10 | (ε, δ)-DP | medical, with public pretraining |
| DP-3D-LDM (Khader et al., MICCAI 2024, arXiv:2407.16405) | controllable latent 3D DP | FID 26.77 at ε=10 (vs 92.52 w/o pretrain) | (ε, δ)-DP | 3D medical |
| RAPID (arXiv:2502.12794, 2025) | retrieval-augmented DP | 1–5 FID at matched ε | (ε, δ)-DP | newest, recommended |

**The operational economics.** DP-SGD at ε=10 buys you a publishable formal guarantee but pays ~10 FID and 2–4× compute. Rejection cascades buy you no formal guarantee but pay ~0 FID and ship today. The honest decision rule: if the *generator weights* leave the security boundary (model card, HuggingFace, customer deployment), DP-SGD is required. If only the *outputs* leave, after rejection filtering, empirical rejection is adequate for everything below the regulatory threshold (see `05-regulatory-privacy.md`). Belt-and-suspenders for the highest-stakes work: DP-finetune the last layers on the in-house dataset (cheap, ~5 FID), keep the rejection cascade on outputs, run D-TRAK on the top-1% closest pairs as audit.

**This is the version we adopt.** Two-space FAISS NN reject at the 5th-percentile real-real distance, SSCD-medical reject at 0.5, MIA-AUC tracked per generator version (kill switch at 0.65), D-TRAK forensic check on any memorized output. DP-SGD reserved for generator-weight release.

---

## 3. Data Filtering and Curation at Scale

The Phi-3 lesson — Microsoft's small models trained on a few hundred billion *carefully filtered* tokens beating models trained on trillions — is the right mental model for medical synthetics: **the rejection rate is the product**. Nemotron-CC (NVIDIA, arXiv:2412.02595) operationalizes this for text: classifier-ensemble quality scoring, targeted synthetic rephrasing of the top documents. The medical-imaging analog is largely uninvented but the primitives transfer.

**Gradient-based selection.** LESS (Xia, Malladi et al., ICML 2024, arXiv:2402.04333; code at `github.com/princeton-nlp/LESS`) does for instruction tuning what we want for synthetic curation: compute low-rank Adam-aware gradient features for each candidate sample, then select by similarity to a "validation gradient" representing the downstream task. 5% of LESS-selected data outperforms 100% of the unselected pool. Direct medical-imaging port: compute gradient-features of the downstream classifier on each candidate synthetic image; rank by inner product with the gradient signal from the *real held-out validation set*; keep top-k. Datamodels (Ilyas et al., 2022) is the more principled but more expensive ancestor. TRAK / D-TRAK (§2) attribute *from* generated samples *to* training samples; here we want to attribute *from* candidate synthetic *to* downstream performance — same machinery, opposite direction.

**Embedding-space diversity selection.** The complement to per-sample utility is corpus-level coverage. Build a RadDINO embedding for every candidate, cluster with k-means (k = 5× number of target classes is a defensible default), and select a *coverage-balanced* subset rather than a quality-only subset. FAISS IVF for the ANN, KMeans++ init for the clustering; effective rank of the selected feature covariance must be ≥70% of the real-set effective rank (Roy & Vetterli 2007; the standard from `04-evaluation-methodology.md` §6). Within a cluster, fall back to LESS-style utility ranking.

**Automated rejection cascades, ordered cheapest-first.** (1) Anatomy parse: TotalSegmentator runs end-to-end on volume; reject if fail. (2) Cross-model verification (METHOD Step 2): mean IoU vs conditioning mask < threshold → reject. (3) RadDINO NN-distance: reject if cosine ≥ 0.97 or below 5th-percentile real-real. (4) Detector test (real-vs-synth classifier): per-sample probability of "synthetic" above a calibrated upper tail → reject. (5) Gradient-utility ranking (LESS-port): rank, take top fraction. (6) Cluster-balance enforcement. Each gate runs on a separate worker (§7) and emits a structured `synthetic_outcomes`-style row.

**The yield question.** Is 90% rejection too aggressive? In LESS, 95% rejection was *better* than 0%. In Nemotron-CC, ~70% of crawl is rejected. For medical synthetics, *Synthetically Enhanced* (Khosravi et al., eBioMedicine 2024, arXiv:2311.09402) and *DiNO-Diffusion* (arXiv:2407.11594) show downstream AUC plateaus past ~3× real-data-size and degrades slightly past ~5×, which translates to a "sweet spot" of ~50–70% rejection from a raw generator producing ~10× real-data-size. The honest answer: at 50% rejection you're shipping noise; at 90% rejection you're throwing away the long tail you needed; somewhere around 65–75% is where the per-class TSTR curves we have seen flatten. The number is dataset-specific. Run the curve.

**This is the version we adopt.** Cascade with stages 1–6, target rejection ~70%, target shipped corpus ≈ 3× real-data-size, recompute the curve quarterly. The downstream-AUC mixing curve from `04-evaluation-methodology.md` §2 *is* the validation of the rejection rate; if the curve peaks at α<0.7 real fraction, the synthetic is good enough that rejection can loosen; if it peaks at α>0.85, tighten.

---

## 4. Model Collapse and the Synthetic Mixture Ratio

The model-collapse literature is the single most important external input to a synthetic-data program — and the easiest one to misread.

**The headline.** Shumailov et al., *AI Models Collapse When Trained on Recursively Generated Data* (Nature 631:755–759, 2024; née *The Curse of Recursion*, arXiv:2305.17493) — training recursively on a generator's own output causes tail collapse and distributional drift across generations. The follow-up *A Note on Shumailov et al.* (arXiv:2410.12954) and Dohmatob et al., *Strong Model Collapse* (arXiv:2410.04840, ICLR 2025) sharpen the result: even 1% synthetic in the pretraining mix is enough to disrupt scaling laws; *A Tale of Tails* (Dohmatob et al., ICML 2024, PMLR v235) frames it through scaling-law geometry.

**The counter-headline that matters more.** Gerstgrasser, Schaeffer et al., *Is Model Collapse Inevitable? Breaking the Curse of Recursion by Accumulating Real and Synthetic Data* (arXiv:2404.01413, 2024; Stanford SALT) — if synthetic *accumulates* alongside the original real data rather than *replacing* it, test error has a finite upper bound independent of recursion depth. **Accumulation, not replacement, is what avoids collapse.** This is the doctrine `METHOD.md` already adopts ("Mix, don't replace") but the citation chain is worth keeping straight: Shumailov shows the failure mode, Gerstgrasser shows the fix, Dohmatob shows the fix is fragile if synthetic dominates.

**The mixing ratio.** Golden Ratio Weighting Prevents Model Collapse (He, Xu, Cheng, arXiv:2502.18049, 2025) derives the asymptotically optimal real-vs-synthetic loss weight; in several limits it is 1/φ ≈ 0.618 on real, 1 − 1/φ ≈ 0.382 on synthetic (so real is up-weighted by ~1.6×). *Preventing Model Collapse Under Overparametrization* (arXiv:2509.22341, 2025) extends to the ridge/interpolation regime. *Collapse or Thrive?* (arXiv:2410.16713, 2024) tests it empirically. The METHOD.md weighting (real 1.5–2×) is consistent.

**The synthetic-fraction frontier in medical imaging.** Quantitatively: Ktena, Wiles, Albuquerque et al. *Generative models improve fairness of medical classifiers under distribution shifts* (Nature Medicine 30, 2024) — synthetic-augmentation reduces worst-subgroup disparity by 74.7%, *without* aggregate AUC regression, at a synthetic fraction in the 1–3× real range. *Synthetically Enhanced* (Khosravi et al., eBioMedicine 2024, arXiv:2311.09402) — downstream AUROC plateaus at ~2× synthetic and is matched by 3× synthetic-only training on some sets; degradation appears past ~5× on others. *Is synthetic data effective in maintaining clinical biomarkers?* (PMC 11826350, 2025) and *Synthetic Simplicity* (arXiv:2407.21674) report the same shape: monotone-improving up to ~2–3× real, plateau, then mild degradation past ~5×. No medical-specific paper as of May 2026 demonstrates *recursive* (generation-on-generation) collapse — partly because no one is training generators recursively in production, partly because the experiment is expensive. **We have no good empirical evidence that medical generators avoid Shumailov-style collapse if you do recurse.** Treat that as an empirical open question (see §"What we still don't know").

**The "real anchor" doctrine.** Per `METHOD.md` and `04-evaluation-methodology.md`: a frozen, real-only evaluation anchor that no synthetic ever touches; if per-class mAP on this anchor regresses by more than the bootstrap CI when a synthetic batch is added, the batch is rejected. This is the load-bearing rule because it is the only signal that does not degrade with synthetic accumulation. The schema in `06-backend-integration-audit.md` (`gold_pool` with `(id, version)` composite PK and `is_active` soft-retire) is already structurally correct for this.

**This is the version we adopt.** ≤70% synthetic by count (hard cap), accumulation-not-replacement on every new real label batch, golden-ratio loss weighting (real ≈ 1.5–2× synthetic), frozen real-only eval anchor (gold_pool) with per-class bootstrap regression test. The `training_runs` schema in `06-backend-integration-audit.md` already captures real/synth weights as `NUMERIC(4,2)` — wire those to the doctrine, not to defaults.

---

## 5. Hard-Case and Long-Tail Generation

The easy half of synthetic data is making more of what you already have. The hard half is making the cases you do *not* have: rare diseases, edge presentations, what-the-classifier-almost-gets-right. This is also where synthetic earns the most marginal AUC per sample and creates the most risk.

**Uncertainty-targeted generation.** TSynD (Niemeijer, Ehrhardt, Uzunova, Handels, *Targeted Synthetic Data Generation for Enhanced Medical Image Classification*, arXiv:2406.17473, MICCAI 2024) is the canonical implementation: at inference time, perturb the autoencoder latent so that the downstream classifier's epistemic uncertainty (mutual-information measure) is *maximized*, then decode. The generator targets the underrepresented manifold rather than the dense manifold. Reported gains on multiple medical classification tasks, including improved robustness against test-time augmentation and adversarial attacks. Strong primitive; should be the default for hard-case generation rather than text-prompt sampling.

**Failure-mode synthesis.** *Identifying and Mitigating Model Failures through Few-shot CLIP-aided Diffusion Generation* (arXiv:2312.05464, 2023) — find sub-populations on which a classifier underperforms, condition diffusion on a few-shot description of that sub-population, generate, augment. Reported ~21% accuracy improvement on hard sub-populations across 40 models. The medical port is straightforward: cluster the held-out validation set's misclassified samples (RadDINO embedding), generate synthetic copies of each cluster centroid using mask-conditioned diffusion, retrain. *Mask-Guided Attention Regulation for Anatomically Consistent Counterfactual CXR Synthesis* (arXiv:2603.04130) is the chest-X-ray-specific instantiation of this targeted approach.

**Rare-disease synthesis — where this matters most and is most dangerous.** A generator that has seen 30 cases of a disease can produce thousands. The trap: per Dar 2024 and Carlini 2023, the *rare cases are the ones the generator most likely memorizes*. So the synthetic samples that look like the highest-value training data are also the most likely to be near-replicas of the 30 real cases. The mitigation stack:
- Augmentation at training time of the rare class (rotation, elastic deformation, intensity jitter) *before* the diffusion model sees them — reduces memorization on the rare class specifically (Dar et al. 2024 finding).
- Hard-rejection memorization gate (§2) with *tighter* threshold on the rare class — drop NN-distance threshold by an additional percentile for rare-class generations.
- Counterfactual pairing (§1) so rare-class samples come with healthy-anatomy partners, reducing the "rare class = pixels of the 30 patients" shortcut.
- Causal-Disentanglement-style methods (arXiv:2504.14450, 2025) that explicitly disentangle pathology features from anatomy for long-tail generation.

**Adversarial-by-design medical samples.** Generating samples that *fool* the classifier (adversarial attacks projected into image space) and retraining on them improves robustness; for medical, this is irresponsible if the adversarial perturbation is imperceptible to a radiologist but flips the label, because the synthetic data then encodes "this is class X" on an image that any human reader would call class Y. **Rule: any adversarial-by-design synthetic must pass a human-perceptibility check.** The TSynD approach (maximize *uncertainty*, not gradient-attack the classifier) is the responsible analog and the one we adopt.

**Closed-loop curriculum.** Generate where the model is weakest → retrain → re-measure → re-generate. This is §6.

**This is the version we adopt.** TSynD-style uncertainty-targeted generation as the default hard-case mode; CLIP-aided failure-mode synthesis as the validation-set-debugging mode; rare-class augmentation pre-training of the diffusion model + tightened memorization threshold + counterfactual pairing on rare classes; explicit ban on adversarial-by-design samples whose perturbations are imperceptible to humans.

---

## 6. Active Synthetic Loops and Curriculum

The closed-loop pipeline — generate → train → evaluate → re-generate where weak — is the most productive and the most dangerous topology for synthetic-data work. Productive because it spends compute on the residual instead of the mass. Dangerous because the loop's stability is fragile.

**Prior art, candidly assessed.** "SynGen-Active" as a named published method did not surface in the search; treat the task brief's reference as a placeholder. What does exist:
- *Reducing Annotating Load: Active Learning with Synthetic Images in Surgical Instrument Segmentation* (arXiv:2108.03534, 2021) — the original "use active learning to pick the samples to *synthesize* around, then label cheaper" loop.
- TSynD (arXiv:2406.17473, 2024) — single-shot uncertainty-targeted generation; the closed-loop generalization is straightforward but is one-shot in the paper.
- *Anatomical Token Uncertainty for Transformer-Guided Active MRI Acquisition* (arXiv:2603.21806, 2026) — uncertainty-guided acquisition, close cousin.
- *Escaping Model Collapse via Synthetic Data Verification* (arXiv:2510.16657, 2025) — closed-loop with verification; the most recent formal treatment.

"MedFlywheel" as a named system did not surface either; the idiom "data flywheel" is widely used but is a description, not a citation. State this in the doc and move on.

**Cadence.** Every epoch is too tight (eval noise dominates); every 5 epochs underuses the signal. The defensible cadence: run the generation-curriculum loop *at every checkpoint that improves real-eval-anchor mAP*, with a minimum gap of ~1 epoch. Each loop iteration generates ~10% of the cumulative synthetic corpus targeted at the per-class entropy of the current model, and goes through the full 7-stage rejection cascade.

**Feedback collapse and how to monitor it.** The loop's failure mode is the model overfitting its generator's biases — every iteration the generator gets better at filling the *measured* gaps and worse at filling the *unmeasured* gaps. Three measurements catch this:
1. **Diversity decay**: effective rank of RadDINO covariance on the *newly admitted* batch trending down across iterations. Reject any iteration whose new-batch effective rank is <80% of the previous iteration's.
2. **Held-out-of-eval test set**: keep a *second* frozen real anchor that does not feed the curriculum signal. If the curriculum-anchor mAP rises while this second anchor's mAP falls, the loop is overfitting the curriculum's measurement.
3. **Detector AUC over generator versions**: real-vs-synth classifier should *not* improve over time. If it does, synthetic distribution is drifting away from real.

Per *Strong Model Collapse* (Dohmatob et al., ICLR 2025), even 1% synthetic in pretraining causes scaling-law disruption; the active loop must therefore preserve real data accumulation and avoid recursive generator training (don't fine-tune the *generator* on its own outputs; only the downstream model consumes the synthetic).

**This is the version we adopt.** Curriculum-on-checkpoint-improvement (not fixed cadence); generation targets per-class entropy of the current downstream model (TSynD primitive); 7-stage rejection cascade per loop iteration; three monitors against feedback collapse (diversity decay, held-out-anchor, detector-AUC trend); ban on generator self-retraining on its own outputs.

---

## 7. Production Quality-Gate Architecture

A pipeline turns the method (METHOD.md steps 1–5) into a DAG with retries, quarantines, audit trail, and a release decision. `06-backend-integration-audit.md` proposed the schema; this section is the runtime.

**Topology.** Six worker stages, each with its own queue, idempotency key, and structured-log emission. The DAG mirrors `06-backend-integration-audit.md` §4 (`synth:generate → synth:verify → synth:memcheck`) extended with three downstream stages:

```
synth:plan       (planner; emits target counts per class)
   │
   ▼
synth:generate   (GPU; mask-conditioned diffusion; emits media row + raw image)
   │
   ▼
synth:verify     (GPU; cross-model IoU; METHOD Step 2; emits iou per organ/lesion)
   │
   ▼
synth:memcheck   (CPU+GPU; FAISS NN in pixel + RadDINO; D-TRAK on flagged)
   │
   ▼
synth:diversify  (CPU; cluster-balance enforcement; effective-rank check)
   │
   ▼
synth:spotcheck  (human-in-the-loop; radiologist sample at calibrated rate)
   │
   ▼
synth:eval       (GPU; short fine-tune; per-class real-anchor mAP regression)
   │
   ▼
admitted | quarantined | rejected
```

Each transition writes to `synthetic_batches.status` (the `synth_batch_status` enum in `06-backend-integration-audit.md` is already shaped for this: `queued → generating → verifying → spot_check → eval_pending → admitted | quarantined | cancelled`). Each stage's *per-sample* result writes to `synthetic_outcomes` (already keyed by `batch_id`; extend the table with a per-stage JSONB column or split into `synthetic_sample_outcomes` keyed by `(batch_id, media_id, stage)`).

**Orchestrator choice.** Three viable tools, each with a real trade-off:
- **Ray** (anyscale/ray): right primitive for the GPU-heavy stages (`synth:generate`, `synth:verify`, `synth:eval`); poor primitive for the DAG state machine.
- **Prefect 3**: Python-native, hybrid execution, good for the DAG layer; weak GPU scheduling.
- **Dagster**: asset-centric (each `synthetic_batch` is an asset with a lineage), strongest audit-trail story; verbose.
- **KubeRay + Dagster**: the production-grade composition. Dagster defines the DAG and assets; KubeRay provisions Ray clusters per stage on GPU node pools. This is the Discord ML stack and the right reference architecture.

Inter-stage transport: Redis Streams with consumer groups (already chosen in `06-backend-integration-audit.md`). Do not use Postgres `LISTEN/NOTIFY` between GPU stages — long-running jobs need durable replay.

**Retry and quarantine semantics.** (a) Generator timeouts → retry up to 2× with different seed; if still failing, mark sample `quarantined_generator`. (b) Verifier IoU below threshold → not a retry; sample is rejected with reason. (c) Memcheck near-duplicate → reject with attribution log (D-TRAK top-3); the *batch* is not retried, but if >5% of batch fails memcheck, the *generator* is quarantined and the batch escalates to engineering. (d) Eval regression on real anchor → batch quarantined; not rejected (preserved for forensic), but does not enter the training pool. The schema field `synthetic_batches.status_reason TEXT` carries the human-readable cause.

**Human-in-the-loop sampling rate.** Spot-check 100 samples per batch is the minimum for ±6% CI per `04-evaluation-methodology.md` §2. Realistic budgeting:
- ~5% of admitted batch volume on first 10 batches of a generator version — calibration.
- ~1% of admitted volume thereafter — steady-state QA.
- 100% radiologist review on any batch flagged by the eval-anchor regression test.
- Major version bump → full Turing test (4 readers × 200 images per `04-evaluation-methodology.md` §3).

Cost: a moonlighting radiologist at $30–60/case, 100 samples ≈ $3–6k, ~3–4 hours; budget this monthly.

**Audit trail per batch.** Every batch must emit:
- Generator model + version + seed + prompt template (already in `synthetic_batches`).
- Conditioning provenance (`conditioning_source` enum, `conditioning_media_ids` JSONB).
- Per-stage pass/fail counts and reasons.
- D-TRAK attribution top-k for any memorization-flagged sample.
- The four-gate result (`synthetic_outcomes` columns `gate1_pass`..`gate4_pass`).
- The model-collapse monitors: diversity-effective-rank, detector-AUC, mixing ratio used in eval fine-tune.
- A signed hash of the admitted-image manifest (for later regulatory reproducibility).

**Release decision.** Auto-admit only if: all four gates pass (`all_gates_pass = TRUE` in `synthetic_outcomes`), per-class real-anchor mAP regression p > 0.05 (bootstrap), spot-check pass rate CI excludes 80%, effective-rank ≥ 70% real-set, MIA-AUC ≤ 0.6 (if last MIA run within 30 days). Otherwise → human release decision.

**This is the version we adopt.** KubeRay + Dagster orchestration; Redis Streams between stages; six worker stages mapping the DAG above; per-batch audit-trail manifest with signed hash; auto-admit gated on six numeric conditions, human release otherwise; spot-check tiered 5%/1%/100% by version maturity and eval-anchor signal.

---

## Quality Engineering Cheat-Sheet (one page, copy this onto the release engineer's wall)

**Generator output, per sample.**
- TotalSegmentator parses image ≥ 95% — if fail, reject.
- Cross-model IoU vs conditioning mask: organs ≥ 0.75, lesions ≥ 0.65, high-stakes ≥ 0.80 — else reject.
- RadDINO NN cosine vs training set: must be below the 5th-percentile of real-real cosine. Concrete CXR figure: hard-reject at cosine ≥ 0.97, human-review at 0.93–0.97. Recalibrate per modality.
- SSCD-medical score < 0.5 — else reject.

**Generator output, per batch.**
- Real-vs-synth detector AUC < 0.65 — else quarantine.
- RadDINO covariance effective rank ≥ 70% of real-set rank.
- Per-class bbox/intensity distribution KS-test p > 0.05 vs real.
- Counterfactual pairs: background-mask AUC ≤ 0.55; non-target organ IoU ≥ 0.97; paired-pixel SSIM in non-lesion ROI ≥ 0.95.

**Privacy.**
- MIA-AUC ≤ 0.6 per generator version (run quarterly, plus on every major bump).
- D-TRAK forensic check on top-1% closest pairs.
- DP-SGD only if generator weights leave the security boundary.

**Mixing.**
- Synthetic ≤ 70% of training corpus by count (hard cap).
- Real loss-weight 1.5–2× synthetic (golden-ratio anchor; `training_runs.real_loss_weight = 1.5` default).
- Accumulation, not replacement; never delete real data to make room for synthetic.

**Curriculum.**
- Loop fires on checkpoint improvement, minimum 1 epoch between fires.
- New-batch RadDINO effective rank ≥ 80% of previous batch's.
- Second held-out anchor must not regress.
- Detector AUC must not trend up over generator versions.
- Never fine-tune the generator on its own outputs.

**Release gate.**
- All four `synthetic_outcomes` gates pass AND per-class p > 0.05 AND MIA fresh AND ≤ 70% synthetic AND audit manifest signed → auto-admit. Else → human decision.

---

## What We Still Don't Know (Open Empirical Questions, as of May 2026)

1. **Recursive model collapse in medical imaging — does it actually happen?** No published paper as of May 2026 demonstrates Shumailov-style collapse on medical generators trained on prior-generation synthetic. Theory says yes (Dohmatob *Strong Model Collapse*); practice in medical hasn't been tested. Open.

2. **The right synthetic-fraction frontier per modality.** Khosravi 2024 and DiNO-Diffusion suggest 2–3× real is the plateau on CXR classification; CT segmentation, MR sequence translation, and pathology tile classification have not been characterized.

3. **D-TRAK at medical scale.** D-TRAK is published on CIFAR/MS-COCO scale; cost on a 100k-image medical training set, especially 3D, is not characterized in any open paper. The compute economics of forensic attribution on a real medical pipeline are unknown.

4. **Counterfactual evaluation metrics.** Attribute amplification (De Sousa Ribeiro 2024) is now measurable; no field consensus on the "fidelity" of a counterfactual pair beyond paired-pixel SSIM in non-lesion ROIs. The Tsaftaris group has proposals; none widely adopted.

5. **MIA in production.** Almost no medical-AI vendor publishes MIA-AUC on their generators. The numbers we'd benchmark against don't exist in the open literature beyond Dar 2024 / Akbar 2024 / *Frequency-Calibrated MIA* (arXiv:2506.14919, 2025).

6. **DP-SGD at radiology scale with downstream-utility preservation.** The Ghalebikesabi result (FID 26.77 at ε=10 with pretraining) is on 256² CXR. 512² and 3D CT volumes at the same ε likely cost 2–3× more FID; this has not been characterized.

7. **Active loop stability.** TSynD is single-shot; no published medical paper runs the closed loop for >3 iterations. Whether feedback-collapse mitigations (diversity decay, second held-out anchor) are sufficient is empirically open.

8. **Rare-disease synthesis at very low N.** When the real rare-disease N is <30, augmentation cannot reliably prevent memorization. The cleanest answer right now is causal disentanglement (arXiv:2504.14450, 2025) — promising, not validated.

9. **Cross-site domain shift via synthetic.** METHOD.md Step 4 prescribes target-distribution sampling; whether this actually closes the cross-hospital deployment gap is anecdotal, not measured. *DiNO-Diffusion* hints at it; nothing definitive.

10. **Counterfactual pairs as a substitute for real labels.** A single counterfactual pair encodes more decision-boundary information than a typical real labeled sample. The exchange rate — N pairs ≈ K real labels for downstream AUC — is unknown and would be the single most useful number to measure.

---

### Anchor references (additions to METHOD.md's list)

- **§1 (causal/counterfactual):** Pawlowski 2020 (arXiv:2006.06485); Sanchez & Tsaftaris 2022 (arXiv:2202.10166); De Sousa Ribeiro 2023 (ICML); De Sousa Ribeiro 2024 attribute amplification (arXiv:2403.09422); BBDM Li 2023 (arXiv:2305.07895); Prob-BBDM 2026; PRISM (arXiv:2503.00196); Latent Drifting (arXiv:2412.20651); Causal-Adapter (arXiv:2509.24798); Stanford latent 3D-brain SCM (DGM4MICCAI 2025).
- **§2 (memorization/privacy):** Carlini 2023 (arXiv:2301.13188); Somepalli 2023 (CVPR) and 2023 NeurIPS (arXiv:2305.20086); Dar 2024 (arXiv:2307.01148, arXiv:2402.01054, Nat Biomed Eng 2025); Duan 2023 SecMI; Frequency-Calibrated MIA (arXiv:2506.14919); Park 2023 TRAK; D-TRAK (arXiv:2311.00500); *Influence Functions for Scalable Data Attribution in Diffusion* (arXiv:2410.13850); Ghalebikesabi 2023 (arXiv:2302.13861); Dockhorn DPDM (arXiv:2210.09929); DP-LDM (arXiv:2305.15759); DP-3D-LDM Khader 2024 (arXiv:2407.16405); RAPID (arXiv:2502.12794).
- **§3 (filtering/curation):** LESS Xia 2024 (arXiv:2402.04333, ICML); Datamodels Ilyas 2022 (arXiv:2202.00622); Nemotron-CC (arXiv:2412.02595); Phi-3 technical report; *Synthetically Enhanced* (arXiv:2311.09402); DiNO-Diffusion (arXiv:2407.11594).
- **§4 (model collapse):** Shumailov 2024 Nature; Gerstgrasser 2024 (arXiv:2404.01413); Dohmatob *Strong Model Collapse* (arXiv:2410.04840) and *Tale of Tails* (ICML 2024); Golden Ratio (arXiv:2502.18049, 2025); Ktena Nat Med 2024.
- **§5 (hard cases):** TSynD (arXiv:2406.17473); CLIP-aided failure synthesis (arXiv:2312.05464); Mask-Guided CXR (arXiv:2603.04130); Causal Disentanglement (arXiv:2504.14450).
- **§6 (active loops):** *Escaping Model Collapse via Synthetic Data Verification* (arXiv:2510.16657); Active+Synthetic surgical (arXiv:2108.03534); Anatomical Token Uncertainty (arXiv:2603.21806).
- **§7 (architecture):** Ray/KubeRay docs; Dagster vs Prefect comparisons (ZenML, Orchestra 2024); `06-backend-integration-audit.md` schema definitions.
