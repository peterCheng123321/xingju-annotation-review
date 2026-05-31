# Embodied Platform Console — North Star (set 2026-05-31)

## One-line goal
**Be the data-quality flywheel for embodied AI:** turn raw robot episodes into QC-verified,
trained-ready, cross-embodiment datasets — and close the loop from field/sim failures back into
labeling. Own annotation + temporal QC + curation + loop orchestration; **integrate, don't rebuild,**
the heavy compute (simulation, training).

## Why this and not "a full MLOps platform"
The gap analysis was decisive: the platform's differentiated core (robotics-native task semantics —
trajectory-segment / success-check / language-grounding / safety-event — plus temporal-IoU gold QC and
LeRobot-native format) is something the general labeling field (Scale, Labelbox, Encord, V7) lacks. The
import/training/sim/deploy modules are currently thin records with no execution. Trying to make all ten
real means trailing NVIDIA/Scale on crowded, capital-heavy ground. Winning means being **best-in-class at
the data-quality + flywheel layer** and wiring everything else.

## Locked assumptions (adjust any)
- **Primary user:** an internal VLA / robotics model team first (dogfood), packaged so other robotics
  teams can adopt. LeRobot format = the interop standard.
- **Posture:** depth on the annotation/QC/curation/loop core; sim & training are *integrations*.
- **12-month definition of winning:** "our VLA team trains only on data that passed this platform's QC
  gate," and a handful of external teams adopt the QC/export format.

## Objectives — now / next / later
**NOW (0–3 mo) — make the core honest & best-in-class**
- Real **LeRobot ingest** end-to-end (parse/index/materialize episodes) — kill the #1 misleading stub.
- **Model-assisted labeling**: import externally-generated pre-labels (correct-not-draw).
- **Proprioception + video co-annotation** (multi-channel signal lane, label regions on the signal) — the
  immature niche we can own; **Hungarian-optimal** temporal IoU.
- A real **QC gate**: an episode/dataset cannot be "trained-ready" unless it passes IoU/coverage thresholds.
- Close the red-team hardening backlog (the 9 lows).

**NEXT (3–9 mo) — close the loop**
- **MCAP** ingest (the consolidating cross-ecosystem standard).
- Wire **training & sim as integrations** (LeRobot trainer, Isaac) so job status reflects real runs.
- Embedding/signal-based **curation & failure mining**.
- **Deployment → monitoring → learning-queue reflow** becomes real (field/sim failures auto-enqueue).

**LATER (9–18 mo) — own the category**
- **Cross-embodiment dataset unification** (Open X-Embodiment / RLDS / LeRobot v3).
- Multi-tenant + governance if productizing externally.
- Become the de-facto **open standard for LeRobot-format episode QC**.

## Explicitly ceded (integrate/consume, don't build)
Full 3D point-cloud / LiDAR / multi-sensor-fusion annotation and synthetic-GT generation — defer to
NVIDIA Omniverse / Encord / Scale. Concentrate scarce effort on the temporal + proprioception + curation
lane where we can lead.

## North-star metric
**% of training runs sourced exclusively from QC-gate-passed data → drive to 100%.**
