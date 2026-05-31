"""Behavior-cloning trainer — PROOF that the platform can actually train a policy.

Trains a small MLP policy (observation.state -> action) on a real LeRobot dataset
(default: the bundled lerobot/pusht episodes under ml/data/pusht). Runs on CPU now;
auto-selects CUDA > MPS > CPU, so connecting a GPU box requires NO code change — the
same command trains at scale.

    python ml/trainer.py --epochs 40
    python ml/trainer.py --data ml/data/pusht --out ml/artifacts/pusht_bc --epochs 40

Outputs a checkpoint (model.pt) + metrics.json the platform's training module registers
as a ModelVersion artifact.
"""
from __future__ import annotations

import argparse
import glob
import json
import time
from pathlib import Path

import numpy as np
import pandas as pd
import torch
import torch.nn as nn


def pick_device() -> str:
    if torch.cuda.is_available():
        return "cuda"            # a GPU box uses this automatically — the "connect GPU" path
    if torch.backends.mps.is_available():
        return "mps"             # Apple-Silicon GPU (what this proof runs on)
    return "cpu"


def load_episodes(data_dir: Path) -> tuple[np.ndarray, np.ndarray, int]:
    """Read the LeRobot data parquet(s) and stack (observation.state -> action) pairs."""
    parquets = sorted(glob.glob(str(data_dir / "data" / "**" / "*.parquet"), recursive=True))
    if not parquets:
        raise FileNotFoundError(f"no data/**/*.parquet under {data_dir}")
    frames = pd.concat([pd.read_parquet(p) for p in parquets], ignore_index=True)
    x = np.stack(frames["observation.state"].to_numpy()).astype(np.float32)
    y = np.stack(frames["action"].to_numpy()).astype(np.float32)
    n_eps = int(frames["episode_index"].nunique()) if "episode_index" in frames else 0
    return x, y, n_eps


class Policy(nn.Module):
    """Tiny BC MLP. Swap this class for a real VLA/diffusion policy later — same trainer."""
    def __init__(self, d_in: int, d_out: int, hidden: int = 128):
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(d_in, hidden), nn.ReLU(),
            nn.Linear(hidden, hidden), nn.ReLU(),
            nn.Linear(hidden, d_out),
        )

    def forward(self, x):
        return self.net(x)


def main() -> dict:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="ml/data/pusht")
    ap.add_argument("--out", default="ml/artifacts/pusht_bc")
    ap.add_argument("--epochs", type=int, default=40)
    ap.add_argument("--batch", type=int, default=256)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()

    torch.manual_seed(args.seed)
    np.random.seed(args.seed)
    device = pick_device()
    data_dir, out_dir = Path(args.data), Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    x, y, n_eps = load_episodes(data_dir)
    n = len(x)
    # standardize (store stats in the checkpoint so inference can de-normalize)
    xm, xs = x.mean(0), x.std(0) + 1e-6
    ym, ys = y.mean(0), y.std(0) + 1e-6
    xn, yn = (x - xm) / xs, (y - ym) / ys
    # train / val split (90/10)
    idx = np.random.permutation(n)
    cut = int(n * 0.9)
    tr, va = idx[:cut], idx[cut:]
    Xt = torch.tensor(xn[tr], device=device); Yt = torch.tensor(yn[tr], device=device)
    Xv = torch.tensor(xn[va], device=device); Yv = torch.tensor(yn[va], device=device)

    model = Policy(x.shape[1], y.shape[1]).to(device)
    opt = torch.optim.Adam(model.parameters(), lr=args.lr)
    lossf = nn.MSELoss()
    n_params = sum(p.numel() for p in model.parameters())

    # Baselines (so "did it actually learn?" is unambiguous): predicting the mean
    # action standardizes to ~1.0; the untrained net is the random-init starting point.
    mean_baseline_mse = float((Yv ** 2).mean().item())
    with torch.no_grad():
        init_val_mse = lossf(model(Xv), Yv).item()

    print(f"[train] device={device} frames={n} episodes={n_eps} params={n_params} "
          f"in={x.shape[1]} out={y.shape[1]}")
    print(f"  baselines: mean-predictor val_mse {mean_baseline_mse:.4f} | untrained net val_mse {init_val_mse:.4f}")
    t0 = time.time()
    history = []
    for ep in range(1, args.epochs + 1):
        model.train()
        perm = torch.randperm(len(Xt), device=device)
        ep_loss = 0.0
        for i in range(0, len(Xt), args.batch):
            b = perm[i:i + args.batch]
            opt.zero_grad()
            loss = lossf(model(Xt[b]), Yt[b])
            loss.backward(); opt.step()
            ep_loss += loss.item() * len(b)
        ep_loss /= len(Xt)
        model.eval()
        with torch.no_grad():
            val = lossf(model(Xv), Yv).item()
            # de-normalized action error in pixels (interpretable)
            pred_px = model(Xv).cpu().numpy() * ys + ym
            mae_px = float(np.abs(pred_px - (yn[va] * ys + ym)).mean())
        history.append({"epoch": ep, "train_mse": round(ep_loss, 5), "val_mse": round(val, 5),
                        "val_mae_px": round(mae_px, 3)})
        if ep == 1 or ep % 5 == 0 or ep == args.epochs:
            print(f"  epoch {ep:3d}  train_mse {ep_loss:.4f}  val_mse {val:.4f}  val_mae_px {mae_px:.2f}")

    secs = round(time.time() - t0, 2)
    first, last = history[0], history[-1]
    ckpt = {
        "state_dict": model.state_dict(),
        "arch": {"d_in": int(x.shape[1]), "d_out": int(y.shape[1]), "hidden": 128},
        "norm": {"x_mean": xm.tolist(), "x_std": xs.tolist(), "y_mean": ym.tolist(), "y_std": ys.tolist()},
        "trained_on": str(data_dir), "device": device,
    }
    torch.save(ckpt, out_dir / "model.pt")
    metrics = {
        "model": "pusht-bc-mlp", "base_model": "mlp-2x128", "optimizer": "adam",
        "device": device, "params": n_params, "frames": n, "episodes": n_eps,
        "epochs": args.epochs, "seconds": secs,
        "mean_baseline_val_mse": round(mean_baseline_mse, 5),
        "untrained_val_mse": round(init_val_mse, 5),
        "val_mse_final": last["val_mse"], "val_mae_px_final": last["val_mae_px"],
        # how much the trained policy beats the no-learning baselines (the real proof)
        "vs_untrained_pct": round((1 - last["val_mse"] / init_val_mse) * 100, 1) if init_val_mse else 0.0,
        "vs_mean_baseline_pct": round((1 - last["val_mse"] / mean_baseline_mse) * 100, 1) if mean_baseline_mse else 0.0,
        "artifact": str(out_dir / "model.pt"),
        "history": history,
    }
    (out_dir / "metrics.json").write_text(json.dumps(metrics, indent=2))
    sz = (out_dir / "model.pt").stat().st_size
    print(f"[done] {secs}s  trained val_mse {last['val_mse']:.4f}  vs untrained {init_val_mse:.4f} "
          f"({metrics['vs_untrained_pct']}% better) / mean-baseline {mean_baseline_mse:.4f} "
          f"({metrics['vs_mean_baseline_pct']}% better)  artifact {out_dir/'model.pt'} ({sz/1024:.1f} KB)")
    return metrics


if __name__ == "__main__":
    main()
