#!/usr/bin/env python3
"""Model-assisted segment auto-labeler — the LEARNED half of the labeling flywheel.

Trains a per-frame skill classifier on HUMAN-ANNOTATED trajectory segments so the
model can PRE-LABEL new episodes (which a human then reviews + corrects in the
viewer). This is the learned complement to the signal-based auto-labeler that
already ships in the annotation viewer (gripper open->closed->open -> approach/
grasp/place), which is the honest "automatic" labeler available TODAY.

----------------------------------------------------------------------------------
HONESTY GATE (read this before trusting any output)
----------------------------------------------------------------------------------
A learned classifier only becomes meaningful with ENOUGH annotated episodes AND a
held-out set. With one annotated episode it is *circular*: training and predicting
on the same episode just reproduces its labels. And the per-frame signal alone is
ambiguous — in the DROID gold, gripper==0 occurs in approach, grasp, AND place — so
a classifier on one example either contradicts itself or memorizes that example's
frame boundaries.

Therefore: with fewer than MIN_EPISODES annotated episodes this script REFUSES to
emit "learned" proposals and tells you to use the signal-based auto-labeler instead.
Annotating more episodes (via the viewer) is exactly what unlocks this — the data
flywheel. The training/eval code below is real and runs the moment the data exists.
----------------------------------------------------------------------------------
"""
from __future__ import annotations
import glob
import json
import os
import sys

MIN_EPISODES = 8            # annotated episodes needed for a non-circular classifier
HELDOUT_FRACTION = 0.25     # episode-level hold-out for an honest accuracy estimate
MEDIA_DIR = os.path.join(os.path.dirname(__file__), "..", "apps", "embodied-platform", "media")
SKILLS = ["approach", "grasp", "lift", "place"]


def discover_annotated_episodes(media_dir: str):
    """An annotated training example = an episode dir with BOTH gold segments
    (human labels) AND a per-frame signal (gripper.json). Returns a list of dicts."""
    examples = []
    for gold_path in glob.glob(os.path.join(media_dir, "*", "gold.json")):
        ep_dir = os.path.dirname(gold_path)
        sig_path = os.path.join(ep_dir, "gripper.json")
        if not os.path.exists(sig_path):
            continue
        try:
            segments = json.load(open(gold_path))
            signal = json.load(open(sig_path))
        except Exception:
            continue
        if isinstance(segments, list) and isinstance(signal, list) and signal:
            examples.append({"id": os.path.basename(ep_dir), "segments": segments, "signal": signal})
    return examples


def per_frame_features_and_labels(example):
    """Frame -> (features, label). features = [gripper_norm, gripper_delta, frame_frac]."""
    sig = [float(v) for v in example["signal"]]
    n = len(sig)
    mx = max(sig) or 1.0
    label_of = {}
    for seg in example["segments"]:
        for f in range(int(seg.get("start_frame", 0)), int(seg.get("end_frame", 0))):
            label_of[f] = seg.get("skill_id", "approach")
    X, y = [], []
    for f in range(n):
        g = sig[f] / mx
        dg = (sig[f] - sig[f - 1]) / mx if f else 0.0
        X.append([g, dg, f / max(1, n - 1)])
        y.append(label_of.get(f, "approach"))
    return X, y


def main():
    media_dir = os.path.normpath(MEDIA_DIR)
    examples = discover_annotated_episodes(media_dir)
    print(f"segment_labeler: found {len(examples)} annotated+signalled episode(s) "
          f"under {media_dir}: {[e['id'] for e in examples]}")

    if len(examples) < MIN_EPISODES:
        print()
        print(f"HONESTY GATE: need >= {MIN_EPISODES} annotated episodes to train a "
              f"non-circular classifier; have {len(examples)}.")
        print("Refusing to emit a learned proposal — on one episode it would just "
              "reproduce the gold (circular), and the gripper signal alone is "
              "ambiguous (gripper==0 appears in approach, grasp, AND place).")
        print("Use the signal-based auto-labeler in the viewer (⚡ 自动标注) for now; "
              "annotate more episodes to unlock the learned model (the flywheel).")
        return 0

    # --- Real training path (runs once MIN_EPISODES annotated episodes exist) ------
    import numpy as np  # local import: only needed on the training path

    cut = max(1, int(len(examples) * (1 - HELDOUT_FRACTION)))
    train_ex, test_ex = examples[:cut], examples[cut:]

    def build(exs):
        X, y = [], []
        for ex in exs:
            xi, yi = per_frame_features_and_labels(ex)
            X += xi
            y += [SKILLS.index(s) if s in SKILLS else 0 for s in yi]
        return np.array(X, dtype=float), np.array(y, dtype=int)

    Xtr, ytr = build(train_ex)
    Xte, yte = build(test_ex) if test_ex else (Xtr, ytr)

    # Small multinomial logistic regression (numpy, full-batch gradient descent).
    K = len(SKILLS)
    Xb = np.hstack([Xtr, np.ones((len(Xtr), 1))])
    W = np.zeros((Xb.shape[1], K))
    Y1 = np.eye(K)[ytr]
    for _ in range(2000):
        Z = Xb @ W
        P = np.exp(Z - Z.max(1, keepdims=True))
        P /= P.sum(1, keepdims=True)
        W -= 0.5 * Xb.T @ (P - Y1) / len(Xb)

    def predict(X):
        Z = np.hstack([X, np.ones((len(X), 1))]) @ W
        return Z.argmax(1)

    acc = float((predict(Xte) == yte).mean())
    print(f"held-out per-frame accuracy: {acc:.3f} on {len(test_ex)} episode(s)")

    # Emit per-episode proposals (merge consecutive same-label frames into segments).
    out = {}
    for ex in examples:
        xi, _ = per_frame_features_and_labels(ex)
        preds = predict(np.array(xi, dtype=float))
        segs, s = [], 0
        for f in range(1, len(preds) + 1):
            if f == len(preds) or preds[f] != preds[s]:
                segs.append({"start_frame": int(s), "end_frame": int(f), "skill_id": SKILLS[int(preds[s])]})
                s = f
        out[ex["id"]] = segs
        json.dump(segs, open(os.path.join(media_dir, ex["id"], "auto.json"), "w"))
    print(f"wrote learned proposals for {len(out)} episode(s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
