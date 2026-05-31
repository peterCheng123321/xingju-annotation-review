# ML — training proof (real data → real GPU training → registered in the platform)

This proves the embodied platform can **actually train a model on real open data**, so productionizing
"training" is just **connect a GPU** — no code change. It is a smoke-scale proof (tiny model, seconds on
CPU/Apple-GPU), not a production policy.

## What it does
1. **Real open data** — `ml/data/pusht/` is the [`lerobot/pusht`](https://huggingface.co/datasets/lerobot/pusht)
   dataset (LeRobot v3 layout): **25,650 frames across 206 episodes**, `observation.state[2]` → `action[2]`
   (videos omitted; ~0.8 MB). See `NOTICE.md` for attribution.
2. **Real training** — `trainer.py` trains a small behavior-cloning MLP (state→action) with PyTorch, on real
   frames. **Device auto-selects `cuda > mps > cpu`** — this run used the Apple GPU (MPS); a CUDA box uses CUDA
   by the same command. Result: held-out `val_mse ≈ 0.040` vs an untrained net `1.07` / mean-predictor `1.00`
   — **~96% better than baseline** in ~3 s. Saves `artifacts/pusht_bc/model.pt` (reloadable) + `metrics.json`.
3. **Platform integration** — `train_and_register.py` runs the trainer, then drives the platform's own API to
   record the training job (queued→running→succeeded), **register the trained checkpoint as a ModelVersion**,
   and activate it — so the console reflects a really-trained model.

## Run
```bash
ml/.venv/bin/python ml/trainer.py --epochs 40            # train + save artifact + metrics
ml/.venv/bin/python ml/train_and_register.py --epochs 30 # train → register + activate in the platform
```
(The `ml/.venv` was created with `python -m venv` + `pip install torch numpy pandas pyarrow fastapi pydantic
httpx`; it is git-ignored. The dataset + the 70 KB `model.pt` artifact are kept.)

## The "connect a GPU" path (what's left for real training)
- `trainer.py` already device-agnostic — on a CUDA host it trains on the GPU with no change.
- Productionization (not in this proof): run training as an **async job/worker** (not in the API request),
  scale the model (the `Policy` class is a deliberate placeholder — swap for a real VLA / diffusion policy and
  add the image/video features), and stream metrics back to the training module. The data path (LeRobot ingest)
  and the model registry/activation are already wired.
