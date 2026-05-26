# 3D Volumetric Synthesis for Medical Imaging (CT/MRI): State of the Field, 2024–2026

## Executive framing

3D medical synthesis is **not** a scaled-up version of 2D natural-image synthesis. Three constraints dominate every architecture choice: (1) memory scales O(N³) with isotropic resolution, so a naive 3D U-Net at clinical resolution (≥512³) is infeasible on a single accelerator; (2) anatomical plausibility (topology, HU/intensity calibration) matters more than perceptual quality; (3) per-slice 2D approaches that "look right" in any one slice produce volumes that radiologists immediately reject due to inter-slice incoherence. The field has converged on **latent diffusion in a 3D autoencoder space** as the dominant pattern — MAISI is the reference implementation — with per-slice and cascaded approaches as pragmatic fallbacks.

---

## 1. 3D diffusion architectures

**3D U-Net diffusion (pixel-space, full volume).** A vanilla 3D U-Net DDPM on a 256×256×128 volume with fp16, gradient checkpointing, and modest channel counts sits around 35–55 GB of activation+optimizer memory at train time on a single H100 80 GB. Inference is cheaper: a single sample fits in ~20–30 GB. Past ~256×256×192, you are forced into tiling, aggressive checkpointing, or latent space. Med-DDPM (Dorjsembe et al., IEEE JBHI 2024; arXiv:2305.18453) reports trained sizes of 128³ and 256³ on a single A100.

**Latent 3D diffusion (the current default).** A 3D VQ-VAE or KL-autoencoder compresses the volume by 4× or 8× per axis (256³ → 64³ or 32³), and the diffusion model operates in that latent. Architecture of **MAISI** (Guo et al., arXiv:2409.11169, Sept 2024) and of the MONAI Generative latent diffusion examples (Pinaya et al., arXiv:2307.15208). Compression by ~64× in voxels gives roughly a 64× drop in attention cost. Makes 512³ generation practical on a single H100.

**Per-slice 2D + 3D consistency.** Two flavors: (a) train 2D, sample 2D, post-hoc enforce inter-slice consistency via a learned 3D discriminator or a TV/L1 z-axis penalty; (b) borrow video-diffusion machinery — temporal attention layers across slice index, à la Stable Video Diffusion (Blattmann et al., arXiv:2311.15127). SADM (Yoon et al., IPMI 2023; arXiv:2212.08228) uses transformer attention across the slice axis. Quality is intermediate.

**Triplane / hash-grid 3D.** Imported from NeRF. In medical, appear in DIF-Net (MICCAI 2023) for sparse-view CT reconstruction. **For generative synthesis from scratch, triplane diffusion in medical is still mostly research-prototype** as of MICCAI 2025.

**Cascaded approaches.** Low-resolution 3D base model (e.g., 64³ or 128³) followed by 2D or pseudo-3D super-resolution slice-by-slice. The most pragmatic pattern when ≥512³ output is needed. MAISI uses a cascaded structure internally.

---

## 2. Concrete 3D pipelines

**MAISI (NVIDIA, MONAI).** The reference open implementation. Trained on ~10,000 CT volumes with paired masks across 127 anatomical classes. Two-stage cascade: mask-generating diffusion + image-generating latent diffusion conditioned on that mask. Resolution: up to 512×512×768 voxels. License: **Apache 2.0** (model weights via NVIDIA NIM / MONAI model zoo — check the specific weight checkpoint). Repo: github.com/Project-MONAI/tutorials (generative/maisi). Compute: training was multi-node A100/H100; inference for a 512×512×512 volume runs in ~30–90 seconds on a single H100 80 GB.

**GenerateCT.** Text-to-CT volume synthesis conditioned on free-text radiology reports. Hamamci et al., ECCV 2024 (arXiv:2305.16037). Two-stage: a CT-ViT encoder/decoder + masked transformer that generates discrete latent tokens conditioned on CLIP-encoded text. Repo: github.com/ibrahimethemhamamci/GenerateCT. License: **CC BY-NC-SA 4.0 on the trained weights (non-commercial)**. Resolution: 256×256×201 at 0.75 mm in-plane.

**Med-DDPM.** 3D DDPM for brain MR synthesis, optionally mask-conditioned. Dorjsembe et al., IEEE JBHI 2024 (arXiv:2305.18453). github.com/mobaidoctor/med-ddpm. License: MIT. Modest scope but clean baseline at 128³–256³.

**HA-GAN.** Sun et al., IEEE JBHI 2022 (arXiv:2008.01910), github.com/batmanlab/HA-GAN. Hierarchical 3D GAN allowing 256³ outputs on modest GPUs. License: MIT. Mostly cited as a pre-diffusion baseline now.

**BrainSPADE3D.** Fernandez et al. extend the 2D BrainSPADE (MICCAI 2022) to 3D conditional MR generation in MONAI Generative; 3D variant described in Pinaya et al. (arXiv:2307.15208). License: Apache 2.0 (MONAI).

**WDM-3D.** Friedrich et al., "WDM: 3D Wavelet Diffusion Models for High-Resolution Medical Image Synthesis," MICCAI 2024 workshop (arXiv:2402.19043). Operates in a wavelet domain to cut memory, reports 256³ brain MR on a single 40 GB GPU. github.com/pfriedri/wdm-3d. License: MIT.

**Bieder et al., "Memory-Efficient 3D Denoising Diffusion Models,"** MIDL 2024 (arXiv:2310.18968). Gradient-checkpointing tricks pushing 3D diffusion to 256³ on 24 GB.

---

## 3. The slice-coherence problem

Independent per-slice 2D diffusion is fast and high-resolution but produces volumes that "flicker": vessels appear and disappear, organ boundaries jitter, intensity drifts. The fundamental cause is that the marginal distribution over each slice can be matched without matching the joint distribution over the stack.

Three families of fix:
- **Temporal/3D consistency losses at training time.** Add a learned 3D critic or a TV-along-z loss. Cheap, partial.
- **Video-diffusion priors.** Train a 3D U-Net with factored spatial+temporal attention (the SVD pattern). Slice index replaces frame index.
- **Explicit 3D conditioning.** Generate a low-res 3D volume first, then condition per-slice high-res 2D diffusion on the corresponding low-res slab (cascade).

The honest trade-off: at the same compute budget, a 3D-native model is anatomically consistent but lower-resolution; a 2D-stack model is higher-resolution per slice but anatomically incoherent unless you spend extra compute on a 3D conditioning signal. Cascading buys you both at the cost of pipeline complexity.

---

## 4. Novel-view synthesis (NVS) for medical

**3D Gaussian Splatting from CT.** Several 2024 papers adapt 3DGS to *reconstruct* CT/CBCT volumes from sparse projections (R²-Gaussian by Zha et al., NeurIPS 2024; X-Gaussian by Cai et al., ECCV 2024, arXiv:2403.04116). This is reconstruction-from-projections, not novel-view-from-volume. **For generative purposes, 3DGS is not currently a competitive primitive** because a Gaussian-splat representation does not naturally encode HU calibration.

**Cut-and-Splat for medical.** Cut-paste augmentation is real and useful, but it is data augmentation, not synthesis. Tools: nnDetection-style cut-and-paste, and the lesion-insertion synthesis in Yang et al., "TumorCP," MICCAI 2021 (arXiv:2107.09843). High-leverage and cheap; use alongside generative models, not instead of them.

**Ultrasound NVS.** Most genuinely interesting for US because the probe angle is a free parameter. Work to look at: Velikova et al. on physics-based US simulation, and recent NeRF-for-US adaptations. Research-prototype territory in 2026.

---

## 5. Conditioning a 3D model

**Mask-conditioned 3D ControlNet.** ControlNet (Zhang et al., ICCV 2023, arXiv:2302.05543) was 2D; the 3D analog exists in practice mostly under different names. MAISI's mask-to-image stage is functionally a 3D ControlNet. BrainSPADE3D does the same for MR. A general-purpose "drop-in" 3D ControlNet library is not stable yet.

**Text-to-3D-medical from reports.** GenerateCT is the existing point of comparison. RoentGen is the 2D X-ray analog.

**Anatomical atlas conditioning.** Standard route: register a population atlas (MNI for brain, TotalSegmentator labels for body CT — Wasserthal et al., arXiv:2208.05868) and use the registered label map as the mask condition. TotalSegmentator (Apache 2.0, github.com/wasserthal/TotalSegmentator) is essentially mandatory infrastructure for body-CT mask conditioning.

**DICOM-metadata conditioning.** Pass kVp, mA, contrast phase, slice thickness, reconstruction kernel as additional conditioning tokens. Not novel but underdocumented in papers. For a synthetic-data platform this is essential to avoid distribution collapse onto one scanner.

---

## 6. Validation specific to 3D

**Per-slice vs whole-volume.** FID on axial slices is the cheapest and most-published metric, and it is **misleading** for 3D: a flickery stack scores fine on per-slice FID. Use FID-3D (3D feature extractor, e.g., Med3D or MedicalNet backbone, Chen et al., arXiv:1904.00625) or report FID on all three orthogonal planes.

**Topology preservation.** No holes inside solid organs, no disconnected vessels. Practical checks: run a segmentation model (TotalSegmentator) on synthetic volumes and verify per-organ connected-component counts and Euler characteristics match real distributions. Hard-to-fake metric.

**HU calibration (CT).** Histogram match per-organ HU distributions against a held-out real set. A synthetic CT with plausible anatomy but liver HU centered at 20 instead of 60 is useless for downstream training.

**MR intensity calibration.** Harder because MR is not absolutely calibrated. Standard practice: report per-tissue intensity ratios (e.g., WM/GM/CSF) and compare distributions.

**Held-out real set comparison.** Train-on-synthetic, test-on-real (TSTR) for a downstream task is the strongest single signal.

---

## 7. Compute reality check (May 2026)

**Memory: 256×256×128 latent-space diffusion.** Working in a 64×64×32 latent (8× spatial compression), training a 3D U-Net with base 128 channels, fp16, gradient checkpointing: roughly 25–40 GB on H100 80 GB at batch 1–2. Pixel-space at the same output resolution is roughly 60–80 GB at batch 1 with checkpointing.

**Per-sample generation time.**
- H100 80 GB, latent diffusion, 256³ output, 50 DDIM steps: ~10–30 seconds.
- H100, MAISI-class 512×512×512: ~30–90 seconds reported (Guo et al., 2024).
- B200 (Blackwell, ~2× H100 throughput, 192 GB HBM): ~2× faster wall-clock; the 192 GB headroom unlocks pixel-space 256³ at usable batch sizes.
- MI300X (192 GB HBM): comparable memory headroom; software stack (ROCm + PyTorch) is workable but expect rough edges around 3D conv kernels.

**Batch size.** Latent space buys batch ~4–8 on a single H100. Pixel space at 256³ is effectively batch 1 with gradient accumulation. EMA weights cost another full model copy.

**Throughput for 1–2 H100s.** Training a MAISI-class model from scratch is not realistic on 1–2 H100s — original MAISI trained multi-node. **Fine-tuning** MAISI is realistic on 1 H100 in days to weeks. Generating ~10,000 volumes at 512³ at ~60 s/volume is ~7 days of wall-clock at full utilization.

---

## Top 3 reproducible 3D pipelines to start with

1. **MAISI** — github.com/Project-MONAI/tutorials (generative/maisi). License: Apache 2.0 (verify per-checkpoint). Compute: inference on 1× H100 80 GB; fine-tuning realistic on 1–2× H100. **Best modality: body CT.** Highest-quality open option, mask-conditioned.
2. **GenerateCT** — github.com/ibrahimethemhamamci/GenerateCT. License: CC BY-NC-SA 4.0 (non-commercial weights). Compute: 1× H100. **Best modality: chest CT with text/report conditioning.**
3. **Med-DDPM** (brain MR) or **WDM-3D** — github.com/mobaidoctor/med-ddpm (MIT) and github.com/pfriedri/wdm-3d (MIT). Compute: 1× A100 / H100. **Best modality: brain MR.**

---

## The small-team 3D playbook (2 engineers, 1× H100, 3 months)

- **Weeks 1–2.** Stand up MAISI inference. Generate 500 CT volumes conditioned on TotalSegmentator masks. Validate HU distributions and per-organ topology. Wire `parent_series_uid` and `geometry.slice_index` to the synthetic outputs.
- **Weeks 3–5.** Build the TSTR loop: pick one downstream task (e.g., liver segmentation), train on synthetic only, evaluate on real held-out.
- **Weeks 6–9.** Fine-tune MAISI on in-house data using LoRA or full fine-tune at low LR. Add DICOM-metadata conditioning (kVp, contrast phase, slice thickness) as additional conditioning tokens.
- **Weeks 10–12.** Add cut-and-paste lesion synthesis (TumorCP-style) on top. Ship v1 synthetic dataset and inference API. If brain MR is in scope, parallelize a Med-DDPM or WDM-3D track.

What a 2-person team **cannot** ship in 3 months: training a foundation 3D diffusion model from scratch, isotropic 512³ pixel-space diffusion, a general-purpose multi-modality model.

---

## Don't try this yet

- **Training a MAISI-equivalent from scratch on 1–2 H100s.** Multi-node compute realities apply; fine-tune instead.
- **3D Gaussian Splatting for *generative* CT/MR synthesis.** Great for sparse-view reconstruction, not yet competitive for generation.
- **Triplane diffusion for whole-volume medical.** Paper-grade results, not production-grade as of 2025/26.
- **Pure per-slice 2D diffusion stacked into a volume without any 3D consistency mechanism.** Radiologists will reject it.
- **General "medical text-to-3D" beyond chest CT.** GenerateCT works in its domain; do not assume it generalizes.
- **Isotropic 512³ pixel-space diffusion on a single H100 at reasonable batch sizes.** Possible at batch 1 with aggressive checkpointing; not practical for iterative R&D.

---

## Volume-resolution honest assessment

On 2026 hardware (H100 80 GB baseline, B200/MI300X 192 GB next tier):

- **Latent 3D diffusion: 512×512×512 is the practical ceiling on 1× H100** for inference, demonstrated by MAISI. Training at this resolution is multi-node territory unless you fine-tune.
- **Pixel-space 3D diffusion: 256³ is the practical ceiling** on 1× H100 with checkpointing.
- **Anything beyond 512³ (e.g., 1 mm isotropic whole-body CT at 512×512×1024) requires cascade or B200/MI300X-class 192 GB memory.** A 1024×1024×1024 isotropic volume is not on the table without cascading.

The architectural bet to make now: **latent 3D diffusion as the base, mask + DICOM-metadata conditioning, optional 2D super-resolution as a cascade stage, TSTR as the validation north star.** MAISI is the right starting point for CT; Med-DDPM or WDM-3D for brain MR.

---

### Key references

- Guo et al., "MAISI," arXiv:2409.11169 (2024).
- Pinaya et al., "Generative AI for Medical Imaging: extending MONAI," arXiv:2307.15208 (2023).
- Hamamci et al., "GenerateCT," ECCV 2024, arXiv:2305.16037.
- Dorjsembe et al., "Three-Dimensional Medical Image Synthesis with DDPMs," IEEE JBHI 2024, arXiv:2305.18453.
- Sun et al., "HA-GAN," IEEE JBHI 2022, arXiv:2008.01910.
- Yoon et al., "SADM," IPMI 2023, arXiv:2212.08228.
- Friedrich et al., "WDM: 3D Wavelet Diffusion," MICCAI 2024 workshop, arXiv:2402.19043.
- Bieder et al., "Memory-Efficient 3D DDPMs," MIDL 2024, arXiv:2310.18968.
- Khader et al., "DDPMs for 3D Medical Image Generation," Scientific Reports 2023.
- Wasserthal et al., "TotalSegmentator," Radiology AI 2023, arXiv:2208.05868.
- Chen et al., "Med3D / MedicalNet," arXiv:1904.00625.
- Yang et al., "TumorCP," MICCAI 2021, arXiv:2107.09843.
- Blattmann et al., "Stable Video Diffusion," arXiv:2311.15127.
- Zhang et al., "ControlNet," ICCV 2023, arXiv:2302.05543.
