# Synthetic Data Generation with Zero In-House Labels: A Medical CV Bootstrap Playbook

## Executive framing

You have a backend (Postgres with per-annotator labels, gold pool, model_version provenance) but no project-specific labels yet. The good news: 2023–2025 has produced an unusually rich set of medical foundation models and public datasets that make a *labels-free month 0* genuinely viable. The bad news: roughly half of the "obvious" public medical datasets have licenses that quietly forbid commercial deployment, and a non-trivial fraction of medical foundation models inherit demographic and protocol biases that contaminate downstream synthetic data.

---

## 1. Bootstrap strategies that need zero in-house data

### 1.1 Foundation models as label oracles

Five model families are production-relevant today:

**MedSAM / MedSAM-2** (Bo Wang lab, Nature Communications 2024; MedSAM-2 preprint 2024). Promptable segmentation trained on ~1.5M medical image–mask pairs spanning 10 modalities. Accepts box or point prompts; outputs binary masks. Apache-2.0 weights. *Failure mode:* underperforms on thin tubular structures (vessels, airways) and on modalities under-represented in training (OCT, fetal US, some pediatric CT). MedSAM-2 adds video/3D propagation; useful for CT/MR volumetric labeling but propagation drift across >40 slices is common.

**TotalSegmentator** (Wasserthal et al., Radiology AI 2023; v2 in 2024). nnU-Net ensemble that segments 117 anatomical structures from CT (v2) and a separate MRI model for ~80 structures. Apache-2.0 code, CC-BY-4.0 weights and dataset. *This is the single most important "free label oracle" for CT today.* Failure modes: pathological anatomy (post-surgical, large tumors displacing organs) degrades performance; pediatric performance is poor (model trained almost entirely on adults); contrast-phase sensitivity for vascular structures.

**RadDINO** (Microsoft, 2024) and **BiomedCLIP** (Microsoft/UW, 2023). Self-supervised (DINOv2) and contrastive (CLIP-style) encoders respectively. Not segmenters — they produce embeddings useful for retrieval, weakly-supervised classification, and as initialization. BiomedCLIP allows zero-shot classification via text prompts; RadDINO gives strong frozen features for chest X-ray and broader radiology. Both MIT-licensed.

**Grounding DINO + SAM-2 ("Grounded-SAM")** for text-prompted detection→segmentation. Apache-2.0. Works surprisingly well for grossly visible findings (consolidation, large nodules, pleural effusion) when prompted with clinical taxonomy terms. *Failure mode:* hallucinates boxes around normal anatomy when the prompt term doesn't actually appear in the image — needs a confidence floor and a "no finding" abstention pathway.

**Florence-2** (Microsoft, 2024, MIT license). Multi-task vision-language model. Useful primarily for natural-image-style tasks but increasingly retargeted to medical via LoRA.

**nnU-Net** (Isensee et al., Nature Methods 2021) is not a foundation model but is the *de facto* baseline labeler for any segmentation task with a public dataset. Apache-2.0.

### 1.2 Atlas-conditioned generation

Take a public segmentation atlas (TotalSegmentator's labelmaps, the OASIS brain atlas, the Visible Human Project surfaces). Use the mask volume as ControlNet conditioning for a 2D/3D diffusion model. The label is the atlas, by construction — there is no inference step that can be wrong. This is the cleanest "synthetic image, real label" pipeline available pre-data. Practical implementations: MAISI (NVIDIA, 2024, Apache-2.0 weights) for 3D CT synthesis conditioned on TotalSegmentator masks; GenerateCT (Hamamci et al., 2024) for text-conditioned chest CT; Medfusion (Müller-Franzes et al., 2023) for 2D radiology.

### 1.3 Copy-paste / X-Paste

X-Paste (Zhao et al., ICML 2023) showed that pasting foreground crops from one dataset onto backgrounds from another, with proper blending, yields competitive detector training data. For medical CV this works for: skin lesions onto skin backgrounds (ISIC crops), lung nodules onto LIDC backgrounds, microcalcifications onto mammography backgrounds. *Caveat:* CT/MR copy-paste must respect HU/intensity priors and Poisson blend boundaries — naive alpha-blending creates artifacts an attentive segmenter learns as the actual signal.

### 1.4 Anatomical priors

SMPL-X (body mesh model; non-commercial license) is mostly useless for internal imaging. More relevant: the TotalSegmentator atlas itself functions as a discrete organ-mesh template; XCAT/XCAT2 (Duke) phantoms produce realistic anatomy but are licensed for research only; the BodyParts3D / ICBM152 / OASIS atlases provide free anatomical scaffolds.

---

## 2. Public medical dataset inventory

The single most-cited resource is **TCIA** (The Cancer Imaging Archive, NIH/NCI funded). TCIA is a *collection of collections* — each sub-dataset has its own license. Treat "TCIA" as a directory, not a dataset. Most collections are CC-BY 3.0 or 4.0 (commercial-allowed with attribution); a meaningful minority are CC-BY-NC or require DUAs. Access is via the TCIA portal (account, no DUA for CC-BY collections) or NBIA Data Retriever. Label quality varies wildly — some collections are single-radiologist, some are panel-reviewed.

**Medical Segmentation Decathlon (MSD)**, Antonelli et al., Nature Communications 2022. Ten tasks: liver, prostate, lung, pancreas, hepatic vessel, spleen, colon, hippocampus, cardiac, brain. CT and MR. ~2,633 3D volumes total. **License: CC-BY-SA 4.0** — *share-alike triggers downstream obligations*. Single or small-panel annotation.

**BraTS** (Brain Tumor Segmentation Challenge, annual 2012–present). Multi-modal MR (T1, T1Gd, T2, FLAIR) with whole tumor / enhancing / necrotic core labels. BraTS 2023/2024 includes >5,000 cases. **License: CC-BY 4.0** for most recent editions, with a DUA for Synapse access. Panel-consensus labels. Excellent ControlNet conditioning.

**LIDC-IDRI**, Armato et al. ~1,018 chest CTs with nodule annotations from 4 radiologists each (per-reader, no forced consensus — this is rare and valuable). **License: CC-BY 3.0** (commercial OK with attribution). Hosted on TCIA. Per-annotator labels map naturally onto your backend's per-annotator schema.

### Chest X-ray quartet

**NIH ChestX-ray14** (Wang et al., CVPR 2017). 112,120 frontal CXRs, 14 disease labels mined from reports via NLP. **License: public domain / no restrictions stated** but NIH terms of use apply. Labels are *report-mined, not radiologist-reviewed* — high label noise; treat as weak supervision only.

**CheXpert** (Stanford, Irvin et al. AAAI 2019). 224,316 CXRs from 65,240 patients. **License: Stanford CheXpert Research Use Agreement — research-only, no commercial use**. This is a license landmine.

**MIMIC-CXR** (Johnson et al., Scientific Data 2019). 377,110 images, with free-text reports. **License: PhysioNet Credentialed Health Data License 1.5.0** — requires credentialing and DUA. **Commercial use prohibited unless separately negotiated.** Another landmine.

**PadChest** (Bustos et al., MIA 2020). 160,868 CXRs from a Spanish hospital. **License: CC-BY-SA 4.0 with non-commercial clause for the labels** — read carefully.

**VinDr-CXR** (Nguyen et al., Scientific Data 2022). 18,000 CXRs from Vietnam, each read by 3 radiologists, with bounding boxes. **License: PhysioNet Credentialed (similar to MIMIC) — research-only**.

**BIMCV-COVID-19** (Vayá et al., 2020). Spanish COVID CXR+CT corpus. **License: CC-BY 4.0**. Commercial-clean.

### Multi-organ CT

**AbdomenCT-1K** (Ma et al., TPAMI 2022). ~1,112 CT scans with liver/kidney/spleen/pancreas masks. **License: CC-BY-NC-SA 4.0** — non-commercial. Not usable for paid product.

**AMOS** (Ji et al., NeurIPS 2022). 500 CT + 100 MR with 15-organ labels. **License: CC-BY 4.0**. Commercial-clean. Strong ControlNet conditioning source.

**TotalSegmentator dataset** (Wasserthal et al., 2023). 1,228 CT volumes with 117 anatomical structures auto-labeled then radiologist-corrected on a subset. **License: CC-BY 4.0** (dataset) and Apache-2.0 (code/weights). Commercial-clean. **The cleanest large CT segmentation corpus for commercial use today.**

**FLARE 22/23/24** (challenge series). Pan-cancer abdominal CT, partial labels. CC-BY-NC-SA for most editions — research-only.

### Cardiac MR

**ACDC** (Bernard et al., TMI 2018). 150 cine MR studies with LV/RV/myocardium masks. **License: CC-BY-NC-SA 4.0** — non-commercial.

**M&Ms** (Campello et al., TMI 2021) and **M&Ms-2** (2022). Multi-vendor cardiac MR. Same non-commercial framing.

### Dermatology

**ISIC Archive** (International Skin Imaging Collaboration). >400,000 dermoscopic and clinical images. **License: per-image, mostly CC-BY-NC or CC-0**. *Filter by license at download time* — the API supports it.

### Pathology

**CAMELYON16 / CAMELYON17** (Bejnordi et al., JAMA 2017). Whole-slide images of sentinel lymph nodes, breast cancer metastasis detection. **License: CC-0** for CAMELYON16, **CC-BY** for CAMELYON17. Commercial-clean.

**TUPAC16** (Veta et al., MIA 2019). Mitosis detection. **License: CC-BY-NC**.

**BACH** (Aresta et al., MIA 2019). Breast histology. **License: CC-BY-NC-ND** — non-commercial *and* no-derivatives, which forbids most synthetic-data uses. Avoid.

**PANDA** (Bulten et al., Nature Medicine 2022). Prostate cancer grading, ~12,000 WSIs. Kaggle competition license — non-commercial.

### Benchmarking

**MedMNIST v2** (Yang et al., Scientific Data 2023). 18 small (28×28 to 224×224) collated datasets. **License: CC-BY 4.0**. Useful for sanity-checking pipelines.

### Chinese-origin datasets

- **CC-CCII** (China Consortium of Chest CT Image Investigation) — COVID CT, CC-BY-NC-SA.
- **iFLYTEK / Tianchi challenges** (Alibaba DAMO): multiple radiology challenges. Licenses vary per-competition; many are *competition-use-only*.
- **AIIB, STOIC, KiPA22**: research-only.

**Practical guidance for the China-deployed platform:** for Chinese-language reports and Chinese-population imaging, you will likely need *direct hospital data partnerships* — the public Chinese dataset landscape is thinner and more restrictive than the US/EU one.

---

## 3. License pitfalls to flag

1. **CC-BY-NC** appears innocuous but blocks every commercial path. AbdomenCT-1K, ACDC, M&Ms, most ISIC challenge data, TUPAC16, FLARE all fall here.
2. **CC-BY-SA share-alike** (MSD, PadChest labels) propagates to derived synthetic data — may obligate release under CC-BY-SA, incompatible with proprietary product.
3. **PhysioNet Credentialed Health Data License** (MIMIC-CXR, VinDr-CXR, eICU, MIMIC-IV) requires individual researcher credentialing and DUAs. Prohibits commercial product without separate agreement.
4. **Re-identification clauses**: NIH ChestX-ray14, TCIA — synthesis can inadvertently produce near-replicas (memorization, see eval report).
5. **Region-specific consent restrictions**: UK Biobank imaging requires an approved research application; commercial use needs a separate commercial agreement.
6. **No-derivatives (-ND) licenses** (BACH) forbid synthetic data generation outright.

**SMPL-X / SMPL** body models are non-commercial unless you buy a commercial license from Max Planck.

---

## 4. Foundation-model-as-labeler pipeline

The canonical loop:

```
unlabeled public corpus
  → foundation segmenter (TotalSegmentator / MedSAM-2 / Grounded-SAM)
  → pseudo-labels
  → human spot-check on a small audit subset (stratified by anatomy, scanner, contrast)
  → keep cases where audit IoU > threshold (typically 0.85 for organs, 0.7 for lesions)
  → use kept (image, pseudo-mask) pairs as ControlNet conditioning
  → diffusion model generates novel images conditioned on the mask
  → (image_synth, mask) is the training pair; mask is reused directly
```

Two failure modes dominate:

**Bias amplification.** TotalSegmentator was trained predominantly on adult Western European CTs; its pancreas segmentation is reliable for normal anatomy but degrades on post-Whipple anatomy, on East Asian body habitus distributions, and on pediatric scans. A synthetic dataset generated from TotalSegmentator pseudo-labels inherits these failure regions.

**Boundary drift.** SAM-family models produce visually plausible but boundary-biased masks. On low-contrast organs (pancreas/CT, prostate base/MR), SAM masks differ from radiologist masks by 3–5mm consistently.

Mitigations:
- **Ensembling label oracles**: agreement between TotalSegmentator + nnU-Net (trained independently on MSD) is a strong filter.
- **Uncertainty filtering**: drop pseudo-labels where the segmenter's softmax entropy in a 5mm boundary band exceeds threshold.
- **Audit pool sampling**: route stratified samples through a single radiologist on your platform (the first real use of the annotation backend — internal QC).
- **Memorization audit**: nearest-neighbor search from synthetic to training set; reject synthetics with NN distance below a threshold.

---

## 5. Public-to-private transfer

Empirical pattern from the literature (Raghu et al., NeurIPS 2019; Azizi et al., Nature BME 2023 on REMEDIS; Tang et al., Nature 2024 on RadFM):

- **Pure transfer (zero in-house labels)**: a model trained on public data only reaches *deployment-grade* performance in narrow domains but fails on hospital-specific protocols, rare findings, and under-represented demographics.
- **N=10–100 in-house labels**: AUC typically lifts 0.04–0.10 from public-only baseline. Dice lifts 0.05–0.15.
- **N=1,000 in-house labels**: usually crosses deployment threshold for common-finding tasks.
- **N=10,000+**: synthetic pretraining gains shrink. Real labels dominate.

**Where synthetic-from-public beats real-public:** when the target distribution differs sharply from public data. Generating *synthesized data that matches the target distribution* using public labels as anatomical scaffolds, then varying scanner/dose/demographics in the diffusion model, can outperform training directly on real public data.

**Domain-shift mitigation:** histogram matching / Nyúl-style intensity normalization for MR; scanner-style transfer (CycleGAN between public-style and target-style); strong test-time augmentation; active learning over the audit pool.

---

## 6. Month 0 → Month 6 sequencing

**Month 0 (pre-data, today):**
- Stand up TotalSegmentator + MedSAM-2 + Grounded-SAM as label oracle services behind a unified API.
- Pull the commercial-clean dataset bundle (see below) and run pseudo-labeling.
- Build the atlas-conditioned diffusion pipeline (MAISI for CT, Medfusion for 2D). Generate a first 10K-image synthetic corpus per modality.
- **Use the annotation backend immediately** for QC — sample stratified audits of pseudo-labels.

**Month 1–2 (still pre-customer-data):**
- Train v0 models on synthetic + public-real-commercial-clean data. Cold-start models for new customers.
- Build the membership-inference / memorization audit.
- Establish license provenance per training sample. Tag every training row with source dataset, license, commercial-clean Y/N.

**Month 3 (at ~100 in-house labels per customer):**
- LoRA / adapter fine-tuning on customer labels.
- Active learning loop: model uncertainty drives which cases hit the human-label queue.

**Month 4–5 (~1K labels):**
- Full fine-tuning on customer data. Synthetic data shifts to rare-class augmentation.
- Customer-specific scanner-style transfer.

**Month 6 (~10K labels):**
- Synthetic = augmentation only.
- Consider replacing public-foundation oracles with internally-distilled labelers.

---

## Recommended starter dataset bundle (commercial-clean)

Five datasets, all CC-BY 4.0 / CC-0 / Apache-2.0, no NC restrictions:

1. **TotalSegmentator dataset** (CC-BY 4.0). 1,228 CT volumes, 117 structures.
2. **AMOS** (CC-BY 4.0). 500 CT + 100 MR, 15 organs.
3. **BraTS 2023/2024** (CC-BY 4.0, Synapse DUA — *verify the specific year's terms*).
4. **LIDC-IDRI** (CC-BY 3.0). 1,018 chest CTs with per-radiologist nodule labels.
5. **CAMELYON17** (CC-BY). Pathology WSIs.

Optional sixth: **BIMCV-COVID-19** (CC-BY 4.0).

## Top 3 bootstrap pipelines for month 1

1. **Atlas-conditioned 3D CT synthesis.** TotalSegmentator masks → MAISI diffusion → synthetic CT volumes with ground-truth-by-construction masks. Target: 50K synthetic volumes covering 117 structures with controlled variation in contrast phase, slice thickness, and simulated noise.
2. **Pseudo-labeled chest X-ray classification corpus.** BIMCV + JSRT + commercial-clean TCIA chest collections → Grounded-SAM/BiomedCLIP zero-shot multi-label classification → diffusion-augmented synthetic CXRs. Target: 200K image-label pairs with explicit "no finding" abstentions.
3. **Pathology tile synthesis.** CAMELYON17 → stain-normalized tile extraction → Diffusion conditioned on tumor/normal class + stain vector → synthetic tiles. Target: 1M tiles balanced across tumor classes.

## License-fatal list — attractive but unsafe for commercial deployment

1. **CheXpert.** Stanford Research Use Agreement is unambiguously research-only.
2. **MIMIC-CXR (and MIMIC-IV).** PhysioNet credentialed access prohibits commercial use.
3. **AbdomenCT-1K and ACDC** (CC-BY-NC-SA family). -NC clause is fatal; -SA contaminates downstream synthetic data.

Honorable mentions: **BACH** (CC-BY-NC-ND blocks synthetic generation outright), **PANDA** (Kaggle competition-only), **SMPL/SMPL-X** (non-commercial without paid license), most **Tianchi/iFLYTEK challenge datasets** (competition-use-only).

---

## Closing operational recommendations

1. **License-tag the training corpus at row level** — add a `source_license` column to model_version provenance.
2. **Treat the annotation backend's gold pool as your QC layer for foundation-model pseudo-labels from day one.**
3. **Build the memorization audit before the first synthetic-trained model ships.**
4. **For China deployment, plan for hospital partnerships in parallel with public-data bootstrapping.**

---

**Key citations.** Wasserthal et al., Radiology AI 2023 (TotalSegmentator); Ma et al., Nat Commun 2024 (MedSAM); Antonelli et al., Nat Commun 2022 (MSD); BraTS challenge series; Armato et al. (LIDC-IDRI); Wang et al., CVPR 2017 (NIH ChestX-ray14); Irvin et al., AAAI 2019 (CheXpert); Johnson et al., Sci Data 2019 (MIMIC-CXR); Bustos et al., MIA 2020 (PadChest); Nguyen et al., Sci Data 2022 (VinDr-CXR); Ji et al., NeurIPS 2022 (AMOS); Bejnordi et al., JAMA 2017 (CAMELYON); Yang et al., Sci Data 2023 (MedMNIST v2); Isensee et al., Nat Methods 2021 (nnU-Net); Azizi et al., Nat BME 2023 (REMEDIS); Akbar et al., 2023 and Carlini et al., 2023 (diffusion memorization); Zhao et al., ICML 2023 (X-Paste); NVIDIA MAISI 2024; Hamamci et al., 2024 (GenerateCT).
