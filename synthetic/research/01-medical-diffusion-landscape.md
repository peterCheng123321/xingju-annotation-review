# Medical-Imaging Generative Models Landscape (2024–2026)

**Scope:** Diffusion and large generative models for CT, MR, X-ray, ultrasound, mammography, pathology. Focus on what's reproducible by May 2026 and what's actually shippable for a pre-data annotation platform.

**Caveat up front:** This report is based on training-time knowledge (cutoff Jan 2026) plus what's commonly known about these projects. Where a specific paper/repo claim is load-bearing it's cited; where extrapolating ("likely H100-class") it's flagged. HuggingFace URLs were not verified live in May 2026 — treat the download links as starting points to confirm, not as guarantees.

---

## 1. Modality-Specific Generative Models

### 1.1 Chest X-ray (most mature modality)

CXR is the easiest medical modality to generate because (a) it's 2D, (b) MIMIC-CXR and CheXpert provide ~400k+ paired image/report data, and (c) the dynamic range is bounded.

- **RoentGen** (Chambon et al., Stanford AIMI, 2022 → updated through 2024). Stable Diffusion v1.5 fine-tuned on MIMIC-CXR with radiology-report conditioning. arXiv:2211.12737. Weights gated through Stanford AIMI registry (research-only, no commercial use, RSNA-style DUA). Single A100 for inference. Still the de-facto baseline.
- **CheXED / CheXGen-style follow-ups** (2024). Improve pathology-faithfulness via classifier-free guidance with a CheXpert-trained classifier in the loop. Several variants on arXiv; few have public weights — most are paper-only.
- **CXR-LLaVA + generative variants** (Lee et al., 2024, arXiv:2310.18341 for the discriminative side; generative spin-offs at MICCAI 2024/25). The interesting direction is *report-conditioned* generation where the LLM grounds the diffusion model.
- **LLM-CXR / UniXGen** (KAIST, 2024). Bidirectional report↔image. Code on GitHub (kakaobrain/uniXgen-style repos). Apache-2.0 in some forks but base weights still MIMIC-restricted.
- **MAIRA-2 / RadFM-image branches** (Microsoft Research, 2024–2025). Multi-modal foundation models, image-generation is a side capability rather than primary. RadFM weights on HF (`chaoyi-wu/RadFM`), research-only.

**Reproducibility verdict:** RoentGen + a CheXpert label-conditioning head is the only path that's been independently replicated multiple times. Everything else has reproducibility caveats.

### 1.2 CT

CT is much harder because of Hounsfield unit (HU) calibration and 3D structure.

- **MAISI** (NVIDIA, "Medical AI for Synthetic Imaging", MONAI project, 2024). Latent diffusion for 3D CT, up to 512×512×768 volumes. Code in MONAI generative repo (github.com/Project-MONAI/GenerativeModels and MONAI tutorials). Apache-2.0 code, model weights via NGC under NVIDIA AI Enterprise terms (commercial use permitted with NVAIE license, otherwise research/non-prod). Needs **at least one H100 (80GB)** for inference at full volume; A100-80GB works with sliding-window. This is the single most important CT release of 2024.
- **GenerateCT** (Hamamci et al., 2023→ECCV 2024). Text-to-3D-CT conditioned on radiology reports. Code github.com/ibrahimethemhamamci/GenerateCT, MIT. Uses CT-RATE dataset. Weights public, commercial-friendly license. Smaller (single A100) than MAISI but lower fidelity.
- **Med-DDPM** (Dorjsembe et al., 2023→2024 journal). Conditional 3D DDPM, originally MRI-focused but CT variant exists. Code on GitHub, MIT. Research-grade — useful as a starting point, not a finished product.
- **CT-FM / Merlin** (Stanford, 2024). Discriminative CT foundation model; not generative but commonly paired with diffusion heads in follow-up work.

**HU fidelity is the differentiator.** MAISI explicitly trains in HU space (clipped to a body-window range, not normalized to [0,1] without a back-mapping). Most natural-image-style ports get this wrong, which is why their outputs look like CT but fail radiomics evaluations.

### 1.3 MRI

- **BrainSynth / Med-DDPM (MRI variant)** — the original Med-DDPM target. Brain T1/T2/FLAIR synthesis. Code public, MIT.
- **HA-GAN, MRI latent diffusion (Pinaya et al., King's College London, 2022→ongoing).** "Brain imaging generation with latent diffusion models." MONAI-integrated. UKBiobank-trained weights NOT public (data DUA forbids redistribution); architecture and training code are. arXiv:2209.07162 and follow-ups.
- **Cardiac MRI synthesis** — several MICCAI 2024 papers (e.g., cine-MRI diffusion with motion conditioning). None has a dominant reproducible release; field is fragmented.
- **MedSyn** (Xu et al., 2024). 3D medical image synthesis with text conditioning, MRI + CT. arXiv:2310.03559. Code: github.com/batmanlab/MedSyn. License Apache-2.0 in repo (verify before commercial use).

**The hard problem for MRI:** sequences (T1, T2, FLAIR, DWI) are physically different signals, not just style variants. Models that treat sequence as a "prompt token" learn correlations but not physics. None of the public models handle this rigorously yet.

### 1.4 Mammography

- **Mammo-Diffusion / breast-lesion synthesis.** Multiple MICCAI / IEEE TMI papers 2023–2025 (e.g., Pinaya group, EMBED dataset, OPTIMAM). Most papers, few reproducible releases.
- **EMBED-conditioned diffusion** (Emory, 2024). EMBED dataset itself is gated. Generated weights typically not redistributable.
- **GAN→diffusion transition is incomplete.** As of early 2026, mammography GANs (DCGAN, StyleGAN-mammo) still outperform many diffusion attempts because mammograms are very high-resolution (3000×4000) and diffusion at that res is expensive.

**Verdict:** No off-the-shelf mammography generator is shippable in May 2026. Plan to train your own once you have ~10k labeled images.

### 1.5 Ultrasound

- **US-specific challenges:** speckle noise is the *signal*, not noise; probe pose and orientation are not metadata in most datasets; tissue appearance is angle-dependent.
- **CardiacUDA / EchoNet-Synthetic** (Stanford, 2024). Cardiac ultrasound (echo) synthesis, trained on EchoNet-Dynamic. Some code public, weights restricted.
- **No general-purpose US diffusion model with public weights exists** that can be confidently pointed to. Most published work is single-site, single-organ.

**Verdict:** Pre-data, ultrasound is the worst-served modality. Don't plan synthetic-US work for the first 6 months.

### 1.6 Pathology (WSI / tile-level)

- **PathLDM** (Yellapragada et al., WACV 2024). Latent diffusion conditioned on text reports. github.com/cvlab-stonybrook/PathLDM. Code MIT, weights research-only (TCGA-derived).
- **HistoLDM / Pathology-Diffusion** — several 2024 variants. Tile-level (256×256 or 512×512) is solved; whole-slide coherent generation is not.
- **NUCLIO / nuclei-conditioned synthesis** (2024–2025). Generate H&E tiles conditioned on a nuclei segmentation. Useful for nuclei-detection augmentation specifically.
- **Virchow / Phikon / UNI** are *encoder* foundation models, not generators, but they're commonly used as discriminators in pathology-diffusion training.

**Verdict:** Tile-level pathology generation is shippable. WSI-coherent generation is not.

### 1.7 Endoscopy / Fundus

- **Fundus:** RetinalGen, EyeDiff (2024). Solid, multiple reproducible repos. Color fundus is essentially a natural-image problem with anatomical constraints, so SD fine-tunes work well.
- **Endoscopy:** Less mature. Colonoscopy polyp synthesis (e.g., PolypGen-Diffusion) exists but each lab has its own pipeline.

---

## 2. General-Purpose Diffusion Adapted to Medical

- **SDXL + medical LoRA.** The dominant pattern in 2024–2025. Take SDXL base, train a LoRA on 5–50k medical images, condition on text or class. Works *visually* for CXR and fundus; fails radiomics for CT/MRI because HU/intensity calibration is lost.
- **Flux.1 medical fine-tunes.** Emerged late 2024. Better prompt adherence than SDXL but commercial license (Flux.1 dev is non-commercial; Flux.1 schnell is Apache-2.0). Few medical fine-tunes have public weights.
- **ControlNet for medical** (Zhang et al. ControlNet, 2023; medical adaptations 2024+). Organ-mask → image is the killer app — you can take a segmentation mask from any source and generate a plausible image. Multiple groups have ControlNet checkpoints for CXR (lung segmentation → CXR), retinal vessels → fundus, etc. Most are research releases on HF.
- **GLIGEN / layout-conditioned** — bbox → image. Used in CXR bbox-labeled augmentation. Less common than ControlNet in medical because bbox labels are rarer than segmentation masks in medical datasets.
- **Med-LoRA / domain adapters.** Many low-rank adapters on SD1.5/SDXL on HF. Quality varies wildly. Treat them as starting points, not production.

**Practical pattern that works today:** SDXL base → medical LoRA → ControlNet (mask-conditioned) → output. This is the stack most "medical synthetic data" startups are actually shipping.

---

## 3. Medical-Specific Challenges Natural-Image Synthesis Doesn't Have

1. **Hounsfield unit fidelity (CT).** Generated CT must produce correct attenuation values in HU, not just plausible greyscale. A liver lesion at -50 HU vs +50 HU is the difference between a cyst and a tumor. Most SDXL ports fail this silently. MAISI is the only major release that addresses it directly.
2. **3D coherence across slices.** A 2D slice-by-slice diffusion produces flickering vessels and discontinuous organs. True 3D latent diffusion (MAISI, GenerateCT) handles this but at huge compute cost. Pseudo-3D (2.5D, slice-aware conditioning) is the practical compromise.
3. **Anatomical plausibility.** Two left kidneys, missing trachea, ribs in the wrong count — all common failure modes. Solved partially by mask-conditioning (ControlNet on atlas masks).
4. **Pathology vs. anatomy disentanglement.** The model must know "lesion" is a semantically meaningful object that can be added/removed on otherwise-normal anatomy. Most text-conditioned models entangle them (you can't generate "same patient, with and without nodule"). Counterfactual diffusion (e.g., DiffuMask, medical counterfactuals — Sanchez/Tsaftaris group, 2024) is the right framing.
5. **DICOM metadata co-generation.** Pixels are necessary but not sufficient — downstream pipelines expect study/series structure, pixel spacing, slice thickness, modality tags. Almost no generative model produces these; you have to synthesize them post-hoc, which is fine but easy to forget.
6. **Bilateral symmetry.** Left/right lung, left/right breast, paired kidneys. Diffusion models routinely violate this. Symmetry-aware losses help; few releases include them.
7. **Annotation co-generation.** For training data, you don't just want the image — you want the mask/bbox/label that goes with it. This is where mask-conditioned generation (start from a mask, generate the image) wins over text-conditioned (start from a prompt, then segment afterwards).

---

## 4. 2025–2026 Frontier

- **BiomedCLIP** (Microsoft, 2023→ongoing). Vision-language encoder, not generative, but underpins most text-conditioning in medical diffusion. HF weights, MIT.
- **BiomedJourney** (Microsoft, 2024). Counterfactual medical image generation — "show this CXR with progressed pneumonia." arXiv:2310.10765. Research release, no commercial license.
- **M3D** (2024). Multi-modal 3D medical foundation model. Code: github.com/BAAI-DCAI/M3D. Apache-2.0. Both generative and discriminative heads.
- **MedSyn** (covered above) — text-to-3D, the most ambitious open release.
- **RadFM** (Wu et al., 2024). Generalist radiology foundation model, image-text bidirectional. Weights on HF, research-only.
- **MINIM / patient-specific synthesis** — late-2025 trend. Generate a *trajectory* of a specific patient's disease progression. Mostly research papers, few releases.
- **Diffusion + LLM hybrids.** Report-conditioned generation where the LLM produces a structured anatomy/pathology description that conditions a layout-aware diffusion model. This is the most promising direction for *controllable* generation — but no single package wraps it cleanly yet.

---

## 5. What's Reproducible / Shippable Today (May 2026)

The honest list. "Shippable" = public weights, documented inference, runs on a single 80GB GPU, license permits at least research/internal use.

| Model | Modality | Weights | License | Compute |
|---|---|---|---|---|
| RoentGen | CXR | Stanford AIMI gated | Research only | 1× A100 |
| MAISI (MONAI) | CT 3D | NGC | NVAIE / non-prod research | 1× H100 80GB |
| GenerateCT | CT 3D | HF / GitHub | MIT (verify) | 1× A100 80GB |
| MedSyn | CT/MRI 3D | GitHub | Apache-2.0 (verify) | 1× A100 80GB |
| PathLDM | Pathology tile | GitHub | MIT code / research weights | 1× A100 |
| Med-DDPM (MRI brain) | Brain MR | GitHub | MIT | 1× A100 |
| BrainLDM (MONAI) | Brain MR | partial | Code Apache-2.0, weights restricted | 1× A100 |
| ControlNet + SDXL medical LoRAs | CXR, fundus, derm | HF (various) | Mixed — SDXL OpenRAIL, LoRAs vary | 1× A100 40GB |

**End-to-end pipelines (not just paper code):**
- **MONAI Generative** (github.com/Project-MONAI/GenerativeModels) — the closest thing to a "PyTorch-Lightning for medical diffusion." Apache-2.0, well-maintained, integrates MAISI, BrainLDM, Med-DDPM patterns.
- **NVIDIA Clara / Holoscan** — commercial pipeline including MAISI. Enterprise license.
- **Stanford AIMI registry** — gated but curated.

---

## Top-5 Pre-Trained Models for 4-Week Integration

Picked for: public weights, viable license, documented inference, single-GPU.

1. **MAISI (CT 3D)** — github.com/Project-MONAI/GenerativeModels + NGC weights. License: Apache-2.0 code, NVAIE/research weights. Compute: 1× H100 80GB. Best-in-class CT generator with HU-correct outputs.
2. **MedSyn (CT/MRI 3D, text-conditioned)** — github.com/batmanlab/MedSyn. License: per repo (verify Apache-2.0 status). Compute: 1× A100 80GB. Text-to-3D is the killer feature for prompt-driven augmentation.
3. **RoentGen (CXR)** — Stanford AIMI gated. License: research/non-commercial DUA. Compute: 1× A100 40GB. The CXR baseline everyone benchmarks against.
4. **PathLDM (pathology tile)** — github.com/cvlab-stonybrook/PathLDM. License: MIT code, TCGA-derived weights research-only. Compute: 1× A100. Tile-level only — don't promise WSI.
5. **SDXL + ControlNet (mask→CXR/fundus)** — base model HF, medical ControlNets various HF repos. License: SDXL OpenRAIL-M (permissive for most uses; verify per-LoRA). Compute: 1× A100 40GB. Most flexible for mask-conditioned generation across multiple modalities.

---

## "Don't Bother Yet" List

1. **Whole-slide pathology generation.** Tile-level is fine. Coherent 50k×50k WSI generation isn't there. Wait 12+ months.
2. **General-purpose ultrasound diffusion.** No reproducible cross-site, cross-probe model exists. Train your own on a narrow target (e.g., echo) once you have data, or skip.
3. **High-resolution mammography (full 3000×4000).** Diffusion at native mammo resolution still loses to GANs and to crop-then-stitch pipelines. Use crops, don't try full-field.

---

## Pre-Data Bootstrap: Zero-Data vs. Need-Data

**Zero in-house data needed (can ship Day 1):**
- RoentGen for CXR (already trained on MIMIC-CXR — generates novel CXRs from text).
- MAISI / GenerateCT / MedSyn for CT/MR (pre-trained on CT-RATE, UKB, etc.).
- PathLDM for H&E tiles (pre-trained on TCGA).
- SDXL+medical LoRA for fundus, CXR, dermatology.

These give you a synthetic-data flywheel without ever holding a labeled image — but you'll be generating images from the *training distribution of the original model*, not from yours. Useful for cold-starting annotator UX, rubric calibration, prelabel testing.

**Need ≥1k–10k images of your distribution:**
- ControlNet fine-tuning on your masks.
- Med-LoRA on SDXL/Flux specialized to your scanner/protocol.
- Pathology nuclei-conditioned generation.

**Need ≥50k–100k images:**
- Training a new 3D latent diffusion from scratch (MAISI-class).
- Patient-specific / disease-trajectory models.
- Site-specific scanner-conditioned generation.

**Need ≥500k images + paired text:**
- Foundation-model-scale (BiomedJourney, RadFM-class) training. Not realistic for a pre-data startup; consume them, don't build them.
