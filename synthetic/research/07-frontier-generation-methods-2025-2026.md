# Frontier Generation Methods for Medical Imaging (2025–2026)

**Scope:** Methods that arrived or matured between late 2024 and May 2026 and that change the *architecture* of a medical-synthetic-data pipeline — not the modality coverage, not the regulatory wrapper, not the eval gates. Those are covered in reports 01–06. This is about the engines under the hood: DiTs, flow matching, consistency distillation, video diffusion, multi-contrast co-generation, tuple generators (image + report + mask), structured-clinical conditioning, and anatomy-as-latent tricks.

**Why this report exists.** Reports 01–06 captured the state of the field through roughly Q1 2025: UNet-based latent diffusion per modality, MAISI / MedSyn / GenerateCT, the public-dataset inventory, the 4-gate eval framework, FDA/EU regulatory posture, the backend audit. Since then, three things shifted: (a) the natural-image generation stack jumped from UNet-LDM to DiT + rectified-flow (SD3, Flux, MAISI-v2); (b) joint image-mask and image-report-mask generators went from research-demo to "this is how you'd actually train a downstream segmenter cheaply" (MedSegFactory, MedJourney/BiomedJourney, RadVLM-style loops); and (c) few-step sampling crossed from a curiosity into a real production lever — 1–4-step distilled medical samplers now make in-the-loop generation during annotator interactions feasible on commodity GPUs. For a small team building a medical annotation+synthetic platform on a 12-month horizon, several of these are no longer optional research curiosities; they reshape what's achievable per-GPU-hour and per-engineer-week. Several others are still publication-only and should not be on the roadmap.

**Caveat up front, in the style of report 01.** Arxiv IDs and GitHub URLs below were located via web search through May 2026; license claims (Apache-2.0, MIT, OpenRAIL, gated) need a 60-second LICENSE-file check before any commercial adoption — most medical releases have ambiguous data-derived restrictions on top of a permissive code license. "Single-H100 doable" estimates extrapolate from paper-reported configs; treat as starting points for a sizing exercise, not as commitments.

---

## 1. Diffusion Transformers (DiT) Adapted to Medical

**Technique.** Replace the UNet denoiser with a Vision-Transformer denoiser operating on a latent grid. Tokens are patch embeddings (typically 2×2 or 4×4 in latent space, i.e. 16×16 or 32×32 in pixel space for an 8× VAE); class/condition info enters via adaptive LayerNorm (DiT-style) or MMDiT cross-attention (SD3-style). The structural advantage over UNet-LDM: a transformer has uniform global receptive field at every layer, while a UNet only reaches global receptive field at its bottleneck. For anatomical objects that span the field — bilateral lung outlines on CXR, long bones on rad films, vessels crossing a CT slab — UNet bottlenecks are a known failure mode. DiT removes the bottleneck.

**Why patch size matters for medical.** Patch size sets the spatial granularity at which the model can place pathology. For a CXR rendered at 512×512 with an 8× VAE the latent is 64×64; a patch-2 DiT has 1024 tokens, a patch-4 DiT has 256 tokens. Small pulmonary nodules (~5 mm) project to roughly 5–10 latent pixels — well below one patch-4 token. Empirically the patch-2 (or patch-1 with smaller hidden width) variants are what hold up on nodule fidelity; the natural-image default of patch-2 happens to also be the right answer here, but anyone reaching for a patch-4 to fit budget will silently destroy small-lesion generation. For CT volumes (3D), the same logic plus a temporal/Z axis: 3D MedDiffusion uses a patch-volume autoencoder followed by transformer denoising specifically so 512³ volumes don't blow out the token budget.

**Key models / papers.**
- **MedDiT** (Wang et al., arXiv:2408.12236, Aug 2024) — knowledge-graph-controlled DiT for virtual simulated-patient image generation. Multi-agent system (KG agent + chat agent + image agent). Useful as a *pattern* (DiT conditioned on structured patient attributes) more than as a deployable model — code is research-grade, not a generation foundation.
- **MedDiTPro** (KDD 2025, Penn State / CityUHK) — prompt-guided DiT for multimodal *longitudinal* EHR-and-image synthesis. The natural follow-on to BiomedJourney's counterfactual framing, now on a DiT backbone.
- **Med-Art** (Guo et al., arXiv:2506.20449, June 2025; project page https://medart-ai.github.io/) — PixArt-α (DiT) fine-tuned for 2D medical text-to-image generation with a Hybrid-Level Diffusion Fine-tuning (HLDF) approach that adds a pixel-level loss to fight the oversaturation that hits when you LoRA a natural-image PixArt onto small medical sets. Reports SOTA over SD1.5/SDXL/PixArt baselines on two small-scale medical sets. The interesting claim: HLDF lets you fine-tune a DiT on a *small* medical dataset, which is exactly the regime small teams operate in.
- **3D MedDiffusion** (Wang et al., arXiv:2412.13059, Dec 2024; IEEE TMI 2025; code https://github.com/ShanghaiTech-IMPACT/3D-MedDiffusion) — Patch-Volume VQ-AE + DiT-style BiFlowNet for 3D CT/MRI up to 512³. Public code and weights.
- **U-DiT** (Tian et al., arXiv:2405.02730) — natural-image variant; downsample QKV tokens inside a U-shaped DiT. Not medical, but the architectural pattern (UNet skip topology + Transformer blocks) is exactly what the medical follow-ups have started copying.
- **MAISI-v2** (Guo et al., arXiv:2508.05772, Aug 2025; tutorial https://github.com/Project-MONAI/tutorials/tree/main/generation/maisi; demo https://build.nvidia.com/nvidia/maisi) — replaces MAISI's UNet-LDM with rectified flow on a transformer-ish denoiser plus region-specific contrastive loss. Reports ~33× sampling acceleration over MAISI-v1. This is the single most consequential CT release in this report. Code and weights distributed via MONAI/NGC under the same NVAIE-vs-research split as MAISI-v1.

**Reproducibility.** Med-Art and 3D MedDiffusion are single-A100-class for inference, multi-A100 for training. MAISI-v2 inference still wants an 80GB H100 (same as v1); training is multi-node. MedDiT/MedDiTPro: research code, not turnkey.

**Verdict — adopt in 2026?** Yes, specifically as the *backbone replacement* track. The pattern to copy: take MAISI-v2 for CT, take a Med-Art-style HLDF PixArt fine-tune for 2D CXR/derm/fundus, take 3D MedDiffusion for general 3D. Do not invest in a custom DiT architecture; the medical-specific contributions are in *losses* (HLDF, region-contrastive) and *conditioning* (KG, EHR), not in the transformer block.

---

## 2. Flow Matching and Rectified Flow for Medical

**Technique.** Replace the DDPM/DDIM stochastic forward-reverse with an ODE that transports a base distribution to data along a straight (or near-straight) path. Flow matching (Lipman et al. 2023, arXiv:2210.02747) trains a vector field v_θ(x,t) to regress onto a conditional flow target between source and target samples. Rectified flow (Liu et al. 2022, arXiv:2209.03003) takes this further: train a flow, then "reflow" it by re-pairing samples along its trajectories, which straightens the ODE and lets you sample in 1–10 steps with quality that DDPM needs 50+ steps for. SD3 (Esser et al.) and Flux both adopted rectified-flow with MMDiT backbones; this is the contemporary natural-image default.

**Why this matters for medical.** Two practical wins. (1) **Sampling speed.** A 3D CT generator at 512³ that needs 1000 DDPM steps is a 20-minute-per-volume affair; rectified flow at 8–16 steps brings it under a minute, which changes whether you can put generation in the annotation UI loop. MAISI-v2 reports 33× acceleration over MAISI-v1 precisely because of this. (2) **Training stability under small-data regimes.** Flow matching has a simpler, lower-variance training objective than DDPM (no SNR-weighted loss balancing, no posterior parameterization choices); MICCAI 2025 papers (e.g. arXiv:2503.00266, "Flow Matching for Medical Image Synthesis," which spans 2D and 3D modalities and supports class/mask conditioning) report converging in 30–50% fewer steps than equivalent DDPM. For a team with <50k labeled images per modality, that's load-bearing.

**Trade-offs.** Flow matching is more sensitive to base-distribution choice (typically Gaussian, sometimes data-noise). Conditioning behaves *almost* the same as in DDPM (CFG works), but reward-guided sampling and classifier guidance both need slight adaptation — the score is replaced by a velocity field, and naive plug-in of classifier-gradient pushes the trajectory off-manifold faster. Several 2025 alignment papers (e.g. arXiv:2512.05116 "Value Gradient Guidance for Flow Matching") address this; medical work has not yet caught up.

**Key models / papers.**
- **Flow Matching for Medical Image Synthesis** (arXiv:2503.00266, March 2025; MICCAI 2025) — the most general medical flow-matching framework to date. Supports 2D and 3D, class- and mask-conditioning, multiple modalities. Reports speed-quality Pareto improvements over equivalent DDPM/LDM baselines.
- **MAISI-v2** (arXiv:2508.05772) — rectified flow on 3D CT, ~33× faster than MAISI-v1.
- **T1C-RFlow** (arXiv:2509.24194, Sep 2025) — 3D rectified-flow latent model that synthesizes T1-contrast MRI from pre-contrast multi-parametric MRI (T1w + T2-FLAIR). Trained on BraTS 2024. Clinical framing: contrast-agent-free T1C (avoid gadolinium).
- **MedSymmFlow** (arXiv:2507.19098) — symmetrical flow-matching that fuses generative modeling and classification in a single flow.
- **MedFlowSeg** (arXiv:2604.19675) — flow-matching applied to medical *segmentation*, not generation. Worth flagging for the joint-task pipelines in §6.

**Reproducibility.** All papers above are single-A100/single-H100 for inference. MAISI-v2 inherits MAISI's training cost (multi-node); the smaller 2D flow-matching variants are training-feasible on 4×A100 in ~1 week per modality.

**Verdict — adopt in 2026?** Yes — and not as an option. By 2026 anyone training a new medical diffusion from scratch on UNet+DDPM is leaving 5–30× sampling speed on the table and inheriting a more brittle training objective. The drop-in transition is straightforward: keep your VAE, replace the noise schedule and loss with a flow-matching objective, retrain. The non-drop-in part is *reflowing* for true 1–4-step sampling, which adds a second training stage and is where most medical papers stop short.

---

## 3. Consistency Models and Few-Step Samplers for Medical

**Technique.** Consistency Models (Song et al., arXiv:2303.01469, 2023) learn a function f_θ(x_t, t) that maps any noised x_t directly back to x_0 along the same PF-ODE trajectory, enforcing self-consistency across t. The downstream effect: one forward pass gives a sample; 2–4 passes refine it. Latent Consistency Models (LCM, Luo et al. 2023) lift this into a latent space; LCM-LoRA distills any SD-style model into a 4-step sampler via a small adapter. SDXL-Turbo (Sauer et al., adversarial diffusion distillation) is a separate path that also lands at 1–4 steps. Improved consistency training (Song et al., arXiv:2310.14189) closed most of the quality gap with full-step DDPM.

**Why this matters for medical.** Two scenarios. (a) **In-the-loop generation during annotation.** If a radiologist is drawing a contour and the platform offers "generate a counterfactual without this nodule" or "regenerate with a slightly different lesion morphology," that interaction has a ~2 s budget. 50-step LDM doesn't fit; 4-step LCM does. (b) **Training-time augmentation.** Generating 100k synthetic samples for downstream segmentation training is feasible on a single GPU overnight only at 1–4 steps.

**Key medical applications.**
- **PFCM — Poisson Flow Consistency Models for low-dose CT denoising** (Hein et al., PMID 40215159) — combines PFGM++ with consistency distillation. The first solid medical PFCM result; CT denoising rather than de-novo generation, but the architecture transfers.
- **LLCM** (cited in surveys, e.g. arXiv:2410.04000) — leapfrog-integrator latent consistency for medical latent diffusion. Few-step sampling in latent space.
- **Multi-Volume Latent Consistency for limited-angle CT** (arXiv:2603.05183) — applies LCM-style distillation to reconstruction rather than generation, but the LCM machinery is the load-bearing piece.
- **Generic medical LDM + LCM-LoRA distillation** — multiple groups have shipped LCM-LoRAs over RoentGen and SD-based medical fine-tunes (HF model cards through 2025). Quality drop is real but acceptable for augmentation use. Treat these as starting points; quality at 4 steps is materially worse than at 50 steps and you have to re-run gate G2/G3 evals from report 04.

**Reproducibility.** LCM-LoRA distillation is genuinely cheap — a few A100-days for a SDXL-class model. Consistency *training from scratch* in the medical setting (à la PFCM) is multi-week multi-A100.

**Verdict — adopt in 2026?** Yes for inference acceleration; *no* as a primary training paradigm. The right path: train your generator with flow matching (§2), then distill to 4-step (LCM, ADD, or rectified-flow reflow) for the inference-latency-sensitive paths only. Keep the 50-step version around for highest-fidelity batch generation. Do not promise a single one-step model as your fidelity tier-1; the medical-acceptance gates (G2 pathology faithfulness in particular) will fail at one step for most current distillations.

---

## 4. Video Diffusion for Cardiac Cine, Echo, Dynamic CT

**Technique.** Add a temporal axis. Two families: (a) **factorized space-time** — spatial blocks shared across frames, temporal attention or 3D-conv blocks across frames, used by AnimateDiff and EchoNet-Synthetic; (b) **joint space-time DiT** — full 3D patch tokens across (T, H, W), used by Sora/CogVideoX/Wan. Frame coherence is the central failure mode: heart wall thickens-then-thins randomly, valves jitter, ventricle volume traces are non-monotonic. The fix is either explicit motion-conditioning (a registered motion field) or strong temporal regularization in the loss.

**Why temporal conditioning matters for medical video.** Cardiac cine MR and echo are not "videos" in the natural sense — they are *gated* acquisitions tied to the cardiac cycle, with R-peaks defining frame phase. A model that generates plausible-looking but ECG-incoherent echo is useless for downstream EF estimation training. The whole frame rate and frame count must match the physical protocol (echo: 30–80 Hz, ~50–200 frames per loop; cine MR: 25–40 phases per cycle).

**Key models / papers.**
- **EchoNet-Synthetic** (Stanford, Reynaud et al., arXiv:2406.00808; MICCAI 2024) — privacy-preserving echocardiogram video generation conditioned on EF labels. The first reproducible synthetic-echo dataset at scale. Downstream EF estimators trained on it approach real-data performance.
- **ECHOPulse** (Li et al., arXiv:2410.03143; ICLR 2025; code https://github.com/levyisthebest/ECHOPulse_Prelease) — first ECG-conditioned echo video generation. Uses VQ-VAE tokenization + masked-visual-token modeling, not full diffusion, which is what buys it the fast decoding. Conditioning on a time-series prompt (ECG) is the methodological novelty. Weights released.
- **EchoAdapter** (MICCAI 2025) — adapts pretrained 2D image diffusion (SD-class) to echo video via adapter blocks, avoiding from-scratch training.
- **Semantic Video Diffusion Models for Long Echocardiogram Generation** (MICCAI 2025) — addresses the long-loop coherence problem (>100 frames).
- **Spatiotemporal Diffusion for Cardiac Cine MR** (arXiv:2403.08749, 2403.08758) — primarily *reconstruction* of accelerated cine MR rather than de-novo generation, but the temporal-coherence machinery is the same. ISMRM 2025 follow-ups confirm robustness improvements.
- **Endora** (Li et al., arXiv:2403.11050; MICCAI 2024; code https://github.com/CUHK-AIM-Group/Endora) — endoscopy video generation with a video transformer + 2D foundation prior. Public.
- **SurGen / SurgSora** (arXiv:2408.14028, 2412.14018) — text-/object-conditioned surgical video generation. Surgical-procedure video is structurally easier than cardiac (no strict periodicity) but motion-control is harder.
- **CogVideoX (arXiv:2408.06072) / Wan 2.1** — natural-image-domain video DiT backbones; no published rigorous medical fine-tune as of May 2026. Several preprints attempt this; none reach reproducibility.

**Reproducibility.** EchoNet-Synthetic and ECHOPulse are single-A100 inference. Endora ditto. Training is 4–8×A100 for a week per model. Cine-MR diffusion reconstruction is well-served by MONAI integrations; de-novo cine MR generation does not have a flagship public release.

**Verdict — adopt in 2026?** Yes for echo (ECHOPulse + EchoNet-Synthetic is a real stack); yes for endoscopy (Endora is reproducible); cautious for cine cardiac MR (reconstruction is mature, generation is research-grade); no for dynamic CT (perfusion, 4DCT) — no flagship public release. The "ECG-conditioned" framing of ECHOPulse is the methodological pattern to copy: any time you have a physiological time-series (ECG, respiration, EEG) paired with imaging, condition on it. Generating without that conditioning will produce plausible-but-physiologically-wrong sequences that fail downstream tasks silently.

---

## 5. Multi-Contrast MR Co-Generation

**Technique.** Generate T1, T2, FLAIR, DWI, and (optionally) T1C jointly from a shared latent rather than as separate runs. Either (a) one VAE with multi-channel input where each MR sequence is a channel, then a single diffusion in that joint latent; or (b) per-sequence VAEs with cross-sequence attention in the denoiser; or (c) a controlnet-style "use sequence X as condition, generate sequence Y" head per missing modality. The shared-latent framing is the right one for BraTS-style downstream segmentation because clinical seg models routinely expect all 4 BraTS sequences (T1, T1Gd, T2, FLAIR).

**Why this matters.** Two clinical scenarios. (1) **Missing-modality imputation.** Real clinical scans frequently lack one of the 4 BraTS sequences (often FLAIR or T1Gd). A model that can fill the missing channel — conditional on the present ones — unlocks training data and inference at sites that don't acquire all sequences. (2) **Joint coherence for downstream segmentation.** Independently generated T1 and T2 of the "same patient" don't share anatomy; the lateral ventricle in one doesn't line up with the other. A joint generator produces a tuple where the ventricle *is* the same ventricle, which is what a BraTS segmenter needs.

**The harder problem.** MR sequences are not style variants — they are physically different signals from different pulse sequences. A model that learns "T1 is brighter here, T2 is brighter there" learns correlations, not the underlying physics. The best-in-class approach is to either (i) co-train with k-space simulation, which nobody has shipped at scale, or (ii) condition on sequence parameters (TE, TR, TI) so the model at least sees the physics inputs. Most current work does neither.

**Key models / papers.**
- **T1C-RFlow** (arXiv:2509.24194, Sep 2025) — generates T1C from T1w + T2-FLAIR via a 3D rectified-flow latent model. Trained on BraTS 2024 glioma/meningioma/metastases. Joint-conditioning ablation: T1w-only and T2-FLAIR-only both underperform the joint version. Pre-contrast → post-contrast inference avoids gadolinium administration, which is the headline clinical use case.
- **T1-contrast enhanced MRI from multi-parametric MRI with latent tumor conditioning** (PMID 39714049) — earlier 2024 work in same vein, also BraTS.
- **Unpaired Multi-Site Brain MRI Harmonization with Image Style-Guided Latent Diffusion** (MICCAI 2025) — adjacent: harmonization across sites/scanners via diffusion, which is the same underlying machinery (treat scanner as a sequence-like variable).
- **3D-MedDiffusion** (arXiv:2412.13059) — claims joint CT and MRI training but the multi-contrast MR co-generation is not its headline use case.
- **MedSyn** (arXiv:2310.03559, covered in report 01) — text-to-3D, can be conditioned on sequence type via text but not a true joint generator.

**Reproducibility.** T1C-RFlow is the only end-to-end joint MR generator with public code as of May 2026 (verify on the linked arxiv page). Single-A100 inference. Training: multi-A100, ~1 week on BraTS-scale data.

**Verdict — adopt in 2026?** Yes if you ship MR — but with a precise scope. The realistic 2026 deliverable is "missing-modality imputation for BraTS-protocol brain MR." Generating a free-form (T1, T2, FLAIR, DWI) tuple from scratch with full physical fidelity is not yet a solved problem at any lab. Plan to consume T1C-RFlow-style models for the specific gadolinium-substitute use case; do not promise a generic multi-contrast generator.

---

## 6. Joint Generation of Image + Structured Report + Segmentation Mask

**Technique.** Train a generator that emits a *tuple* (image, free-text report, pixel mask) from a single latent rather than generating each post-hoc. Variants: (a) generate image first, then a captioner produces the report and a segmenter produces the mask — the "decoupled" baseline, which is what everyone did before 2024; (b) generate image + mask jointly in a dual-stream diffusion with cross-attention (MedSegFactory); (c) generate image conditioned on the *report* and a mask conditioned on the image, then close the loop with a consistency loss (MedJourney, BiomedJourney); (d) full multi-task model where one model emits all three, latent-aligned (the RadVLM-style frontier, not yet at full tuple-generation).

**Why this changes labeling economics.** Annotation cost dominates medical ML budgets. A radiologist's pixel mask of a CT abdomen tumor is $20–$100 of clinician time; a paired image + report + mask tuple of equivalent training value is roughly $0.05 of GPU time at inference if the generator is good enough. The arithmetic only works if the *quality* of the (image, mask) alignment is on par with human labeling, which means failing the report-image faithfulness gate (report says "right upper lobe nodule," mask is in the left lower lobe) is fatal. Joint generation enforces this by construction — both streams condition on each other during denoising, and a misalignment is a loss-function residual rather than a post-hoc check.

**Key models / papers.**
- **MedSegFactory** (Mao et al., arXiv:2504.06897; ICCV 2025; code https://github.com/jwmao1/MedSegFactory) — dual-stream diffusion with Joint Cross-Attention (JCA) between an image-generation stream and a mask-generation stream. The two streams condition on each other at every denoising step. Text-guided across multiple modalities. The single most important release in this section for production teams.
- **JoDiffusion** (arXiv:2512.13014) — "jointly diffusing image with pixel-level annotations for semantic segmentation promotion." Same family as MedSegFactory; not all medical-focused, but the architectural pattern is reusable.
- **Diffusion Semantic Segmentation Model (DSSM)** (Liu et al., 2025, Medical Physics, PMID 40483601) — explicit joint-distribution generative model for medical image segmentation. Cardiac MR, LV MR, chest x-ray.
- **MedJourney / BiomedJourney** (Gu et al., arXiv:2310.10765; NeurIPS 2024; OpenReview ELlBpc0tfb) — counterfactual generation conditioned on a prior image + GPT-4-generated progression description. Triple is (prior image, progression text, new image). Not directly mask-aware but the closest published model to (image, report, image-pair) tuple generation.
- **RoentGen** (covered in report 01) — image-only, report-conditioned; the baseline this section is moving past.
- **MAIRA-Seg** (arXiv:2411.11362) — segmentation-aware multimodal LLM for report generation. Discriminative-side, but illustrates the report-mask-image triangle from the other direction.
- **Learning Segmentation from Radiology Reports** (MICCAI 2025) — uses reports as weak voxel-wise supervision for tumor segmentation. The economic argument here is the same as joint generation's: substitute cheap signals (text reports) for expensive ones (voxel masks).

**Reproducibility.** MedSegFactory has public code; verify the license on the repo (likely permissive). Single-A100 inference. Training: 4×A100 for a week on a per-modality dataset of ~10–50k samples.

**Verdict — adopt in 2026?** Yes — this is the highest-leverage architectural shift for an annotation+synthetic platform. The unit economics flip when you ship MedSegFactory-style joint generation: synthetic (image, mask) pairs become a first-class output of the platform, not a bolt-on. Build the integration: VAE shared, dual diffusion heads, JCA between them, text encoder shared with a small medical fine-tune. The report-channel (RoentGen / MedJourney lineage) is a *third* stream you can add to the same architecture but it's not yet integrated cleanly in any single public release; treat it as a follow-on.

---

## 7. Text and Structured-Clinical-Report Conditioning

**Technique.** Move past CLIP-text as the sole conditioning channel. Real medical generation needs to condition on: free-text reports (CLIP-text or domain BERT), ICD-10/11 codes, lab values, demographics, structured FHIR/HL7 resources, prior imaging studies, and the temporal axis ("6 months later, mild progression"). The serialization choice — string-ify the structured fields and feed through a text encoder vs. a separate structured-data encoder with cross-attention vs. a multi-modal foundation model that natively encodes both — determines whether the conditioning is *understood* or just *correlated*.

**Why beyond-CLIP matters.** CLIP-text was trained on natural-image captions. It tokenizes "TR 4500 ms / TE 90 ms / FLAIR axial" as a soup of digits; it has no concept of HU values, ICD hierarchies, lab reference ranges, or temporal precedence. The downstream effect: a CLIP-conditioned medical model conditions on the *vibe* of a report, not its content. You can flip "right lung consolidation" to "left lung consolidation" in the prompt and the model will sometimes ignore the change. The frontier is replacing CLIP-text with either a medical-trained text encoder (BiomedCLIP, BiomedBERT, RadBERT) or a multi-modal foundation model with cross-modal alignment (Med-PaLM M, RadVLM, RadFM).

**Key models / papers.**
- **RadVLM** (Deperrois et al., arXiv:2502.03333, Feb 2025; weights https://physionet.org/content/radvlm-model/1.0.0/) — 7B-parameter multitask conversational VLM for chest X-ray; >1M image-instruction pairs; report generation, abnormality classification, visual grounding, multi-turn dialog. Not a generator, but the *text encoder* and grounding heads are exactly what should condition a downstream generator. PhysioNet distribution implies a credentialed-access DUA, not a commercial license.
- **MedDiTPro** (KDD 2025) — DiT conditioned on multimodal longitudinal EHR. The first ambitious attempt at full-EHR-conditioned image generation.
- **Med-cDiff** (Hu et al., 2023, MDPI Bioengineering) — earlier conditional medical diffusion; baseline for what "structured conditioning" looked like pre-foundation-model.
- **MedJourney / BiomedJourney** (arXiv:2310.10765) — instruction-conditioned counterfactuals; the instructions are GPT-4-generated structured natural language summarizing the patient's journey.
- **MediSim** (Lipkova et al., PMC12191717) — multi-modal multi-granular EHR simulator that spans structured codes, clinical notes, and medical imaging in one generative framework. Not single-best-in-class on any one task but the holistic framing is correct.
- **Generative Foundation Model for Structured and Unstructured EHR** (arXiv:2508.16054, "Generative Deep Patient / GDP") — CNN-Transformer encoder for structured EHR time-series, fused via cross-modal attention into a LLaMA decoder. The clean pattern for "structured EHR → conditioning signal."
- **SynEHRgy** (arXiv:2411.13428) — decoder-only transformer that synthesizes *structured* EHR. Not images, but the right building block for a joint EHR+image synthesizer.
- **Med-PaLM M** (Tu et al., arXiv:2307.14334, 2023) — generalist biomedical model interleaving language, imaging, genomics. Mostly discriminative/QA, but the architecture is the prototype for multimodal generation conditioned on arbitrary medical inputs. Closed weights.

**On FHIR/HL7 specifically.** As of May 2026 there is no published medical generative model that natively ingests FHIR resources. The MediSim / GDP work treats structured codes (ICD, RxNorm, LOINC) as serialized tokens or via a small encoder; no team has built a FHIR-resource-typed encoder. This is a research gap, not a competitive moat — the path forward is straightforward (encode each FHIR resource type with a small transformer, cross-attend into the diffusion denoiser) but no team has shipped it.

**Reproducibility.** RadVLM, BiomedCLIP, BiomedBERT, MediSim, GDP all single-GPU. Med-PaLM M closed. MedDiTPro: research code.

**Verdict — adopt in 2026?** Yes for a focused subset: replace CLIP-text with BiomedCLIP or RadBERT/RadVLM-text-encoder for every medical generator you train. Add an ICD-code encoder (one-hot or small transformer) as an additional conditioning stream. Defer full FHIR-typed conditioning to month 12+; the engineering cost is significant and no public reference exists. The "control over clinical attributes" frontier is real but most of its value comes from the first two steps; deep FHIR integration is a moat exercise, not a quick win.

---

## 8. Latent-Space and Surrogate-Anatomy Tricks

**Technique.** Move conditioning and/or generation off raw pixels into a structured intermediate: (a) **anatomy-aware latents** — VAEs trained with auxiliary segmentation loss so the latent factorizes by organ; (b) **learned coordinate systems** — NeRF-style INRs that represent an organ as a continuous function f(x,y,z) → intensity, then diffusion in INR-weight space; (c) **encoder-as-conditioner pipelines** — use MedSAM2, RAD-DINO, Virchow, UNI as a frozen visual encoder whose embeddings condition the diffusion denoiser, replacing or supplementing CLIP-image; (d) **mask-as-latent** — generate a structured anatomy map (atlas, mesh, SDF) first, then synthesize pixels conditioned on it.

**Why this is the field's direction of travel.** Raw-pixel diffusion has a known weakness on structured objects: ribs in wrong count, two left kidneys, missing trachea. The hack of conditioning on an anatomy mask via ControlNet (report 01) papers over this; the better fix is to bake anatomy into the *latent space* so the model can't represent anatomically-impossible configurations. INRs and learned coordinate systems extend this to non-grid representations (vessels as curves, surfaces as meshes).

**Key models / papers.**
- **RAD-DINO** (Pérez-García et al., arXiv:2401.10815, updated Feb 2025) — DINOv2-style biomedical image encoder trained on image-only data (no text supervision). Matches or beats language-supervised biomedical encoders on diverse benchmarks; learns anatomical correspondences. Used in 2025 as the conditioning encoder for several medical generators. Weights public, research license.
- **MedSAM2** (Ma et al., arXiv:2504.03600, April 2025) — segment-anything for 3D medical images and videos. As a generation-stack component: its image encoder + memory features are an excellent prior for conditioning. No flagship "MedSAM2-conditioned diffusion" public release yet; the pattern is being adopted in multiple preprints.
- **EDG-CDM** (Lei et al., IET Computer Vision 2025) — encoder-guided conditional diffusion; pretrain encoder via noise-perturbed contrastive, then class-conditional fine-tune; encoder feeds the diffusion conditioning. Explicit demonstration of the "encoder-as-conditioner" pattern in the limited-data medical setting.
- **End-to-End Implicit Neural Representation for Medical Volume Data** (PLOS One 2024) — INR for 3D medical volumes; differentiability and resolution-agnosticism are the practical wins.
- **Multi-organ Implicit Surfaces from 3D Medical Imaging** (Springer Nature 2026) — INR-as-organ-representation; the kernel for INR-conditioned diffusion.
- **INR for scalable 3D reconstruction from sparse ultrasound** (npj Acoustics 2025) — INR for ultrasound; relevant precisely because ultrasound is the modality where raw-pixel diffusion failed hardest in report 01.
- **Semantic Image Synthesis for Abdominal CT** (arXiv:2312.06453) — mask-as-latent: generate the semantic atlas first, then pixels conditioned on it. Older but the conceptual baseline.
- **Virchow / Phikon / UNI** (covered in report 01) — pathology foundation encoders used as discriminators and conditioners.

**Reproducibility.** RAD-DINO, MedSAM2 inference single-GPU. INR-based generators are 2025 research-stage; expect single-organ proofs of concept, not whole-body deployments. The "encoder feeds diffusion" pattern is a straightforward integration — most of the engineering is in matching feature dimensions and choosing the cross-attention layer to inject at.

**Verdict — adopt in 2026?** Adopt RAD-DINO and MedSAM2 as conditioning encoders immediately; this is low-cost, high-leverage, and works on top of any base diffusion model. Defer INR-based generation — beautiful on a single organ, not yet a general-purpose pipeline component. Anatomy-aware latents (auxiliary seg loss in the VAE) are the right next step for any in-house VAE training; the patch-volume autoencoder pattern from 3D MedDiffusion is close to this and is the practical template to copy.

---

## Synthesis: Top-3 Frontier Techniques to Fold In by Month 12

Ranked by (expected impact on platform output quality) × (engineering feasibility for a small team) × (license-clean availability).

**1. Joint image-mask generation via MedSegFactory-style dual-stream diffusion (§6).** Highest ROI. Flips the unit economics of producing labeled training data — every generated image now has an aligned mask by construction, eliminating the post-hoc segmentation pass that was the bottleneck. Reference code public (https://github.com/jwmao1/MedSegFactory). Engineering effort: ~6–8 weeks for one engineer to clone the architecture into the platform's existing VAE/diffusion stack per modality. Compute: 4×A100 for training, single A100 for inference. Pair with RadVLM-text-encoder for the report channel as a follow-on (months 9–12).

**2. Rectified-flow + LCM-distilled sampling for inference latency (§2, §3).** The combination — train with flow matching, distill to 4-step — collapses 50-step LDM inference (10–30 s for 3D, 1–3 s for 2D) into 1–4-step inference (sub-second for 2D, single-digit seconds for 3D). That latency budget is what makes in-the-loop generation during annotator interactions possible. MAISI-v2 is the reference for the CT case; for everything else, the path is take your existing UNet-LDM, swap the noise schedule and loss to flow-matching (no architecture change), retrain, then LoRA-distill to 4-step. Engineering effort: ~3 weeks per modality after initial pipeline shakeout. Caveat: re-run the report-04 G2/G3 gates after distillation — quality at 4 steps is materially worse than at 50, and some pathologies fail.

**3. RAD-DINO + MedSAM2 as conditioning encoders for every generator (§8).** Lowest-cost, highest-coverage win. Replace or augment CLIP-image with RAD-DINO embeddings for radiograph-domain generation; use MedSAM2 features for 3D conditioning. No retraining of the base generator required — bolt on as a cross-attention input. Engineering effort: ~1–2 weeks per integration. Sole risk: RAD-DINO's PhysioNet-style credentialed-access DUA may limit commercial deployment; check before relying on it for a paid product.

These three are independent — they compose. The combined pipeline by month 12 looks like: VAE trained with anatomy-aware loss → flow-matching latent diffusion → dual-stream joint image-mask head → RAD-DINO/MedSAM2-conditioned cross-attention → LCM-distilled for fast inference. Each layer is reproducible from public 2025 code.

---

## "Wait-and-See" List — Methods Not Ready for Production by 2026

- **Full FHIR/HL7-typed conditioning (§7).** No public reference implementation. The first team to ship this gets a real moat, but the engineering cost is significant and the downstream benefit is unproven beyond "CLIP-text plus ICD-code stream." Defer to 2027.
- **End-to-end DiT *trained from scratch* on medical data (§1).** Med-Art and 3D MedDiffusion exist but are clearly behind natural-image DiTs in scale. Take the natural-image pretrained DiT (PixArt-α, SD3, Flux) and fine-tune with HLDF rather than training your own. The medical-from-scratch DiT will be table stakes in 2027–2028, not 2026.
- **Generic multi-contrast MR free-form generation (§5).** T1C-RFlow's narrow framing (T1C from T1w+T2-FLAIR for BraTS) works. A model that emits any 4-tuple of MR contrasts with full physical fidelity does not exist publicly. Don't promise it.
- **Whole-volume 4D dynamic CT generation (§4).** Spatiotemporal cine MR reconstruction is mature; 4DCT *generation* (perfusion sequences, dynamic contrast) has no flagship public model. Treat as research-grade.
- **CogVideoX / Wan / Sora-style natural-video DiT medical fine-tunes (§4).** Multiple preprints, no reproducible weights with clear evaluation against EchoNet-Synthetic / ECHOPulse. Wait 6–12 months.
- **Single-step consistency-trained-from-scratch medical generators (§3).** Distillation works (LCM-LoRA, ADD); pure 1-step consistency training (PFCM aside, which targets denoising not generation) does not yet produce production-quality medical outputs. Stay on the train-50-step → distill-to-4-step path.
- **INR-as-organ-representation diffusion (§8).** Beautiful on single organs in 2025 papers; not a general pipeline component. Revisit in 2027.
- **Report-image-mask *triple* generators (§6).** MedSegFactory does the (image, mask) pair; MedJourney does (prior image, text, new image). No single public model emits the clean (image, full radiology report, voxel mask) triple in one shot. Build it by composing MedSegFactory + a RadVLM-class captioner as a two-stage pipeline; do not wait for a single-shot triple generator.

---

**Bottom line for a small team in 2026.** Three frontier shifts matter materially: dual-stream joint image-mask generation (changes labeling economics), rectified-flow + few-step sampling (changes inference latency and therefore which UX patterns are feasible), and foundation-encoder-conditioned generation (changes anatomical fidelity without retraining the base model). The other five angles in this report are real, are moving, and are worth tracking — but they don't pay back the engineering investment within a 12-month horizon for a pre-data platform. Adopt the three; subscribe to the rest.
