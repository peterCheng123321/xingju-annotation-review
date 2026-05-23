"""One-time: pull a DROID front-camera MP4 + gripper proprio from cadene/droid_100,
trim to ~15s, generate thumbnail sprite, write to assets/embodied/.

Usage:
    python scripts/prep_embodied_demo.py --source-episode 0
    python scripts/prep_embodied_demo.py --probe-only   # dry-run, prints plan
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path


REPO_ID = "cadene/droid_100"
OUT_DIR = Path(__file__).resolve().parents[1] / "assets" / "embodied"
TRIM_SECONDS = 15
SPRITE_FPS = 2  # one thumb per 0.5s
SPRITE_W, SPRITE_H = 128, 72


def _video_filename(episode: int) -> str:
    return f"videos/chunk-000/observation.images.exterior_image_1_left/episode_{episode:06d}.mp4"


def _parquet_filename(episode: int) -> str:
    # DROID parquet shards in cadene/droid_100 are chunked; episode 0 is in chunk-000.
    return "data/chunk-000/episode_000000.parquet"


def probe(args) -> None:
    print(f"[probe] would download from {REPO_ID}:")
    print(f"        - {_video_filename(args.source_episode)}")
    print(f"        - {_parquet_filename(args.source_episode)}")
    print(f"[probe] would trim to {TRIM_SECONDS}s, re-encode H.264 CRF 23")
    print(f"[probe] would extract observation.state gripper dim, write JSON")
    print(f"[probe] would generate sprite at {SPRITE_FPS} fps, {SPRITE_W}x{SPRITE_H}")
    print(f"[probe] would write into: {OUT_DIR}")


def download(episode: int) -> tuple[Path, Path]:
    try:
        from huggingface_hub import hf_hub_download
    except ImportError:
        print("ERROR: pip install huggingface_hub", file=sys.stderr)
        sys.exit(1)
    print(f"[download] mp4 ...")
    mp4 = Path(hf_hub_download(REPO_ID, _video_filename(episode), repo_type="dataset"))
    print(f"[download] parquet ...")
    pq = Path(hf_hub_download(REPO_ID, _parquet_filename(episode), repo_type="dataset"))
    return mp4, pq


def trim_video(src: Path, dst: Path) -> int:
    """Re-encode src to dst, truncated to TRIM_SECONDS. Returns frame count of dst."""
    if not shutil.which("ffmpeg"):
        print("ERROR: ffmpeg not on PATH (brew install ffmpeg)", file=sys.stderr)
        sys.exit(1)
    dst.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run([
        "ffmpeg", "-y", "-i", str(src), "-t", str(TRIM_SECONDS),
        "-c:v", "libx264", "-crf", "23", "-preset", "slow", "-an", str(dst),
    ], check=True, capture_output=True)
    # Count frames in dst
    res = subprocess.run([
        "ffprobe", "-v", "0", "-select_streams", "v:0", "-count_frames",
        "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", str(dst),
    ], check=True, capture_output=True, text=True)
    return int(res.stdout.strip())


def extract_gripper(pq: Path, frame_count: int, dst: Path) -> None:
    """Read observation.state from the parquet, slice to first frame_count rows,
    extract gripper dim (last column of state in DROID schema), write JSON."""
    try:
        import pyarrow.parquet as pq_lib
    except ImportError:
        print("ERROR: pip install pyarrow", file=sys.stderr)
        sys.exit(1)
    t = pq_lib.read_table(pq, columns=["observation.state"])
    state = t["observation.state"].to_pylist()  # list[list[float]]
    if len(state) < frame_count:
        print(f"WARN: parquet has {len(state)} frames, video wants {frame_count}", file=sys.stderr)
    sliced = state[:frame_count]
    # Gripper dim: DROID's observation.state schema is [...joint..., gripper_position]
    # The last index is the gripper. Confirm by inspecting one row in dev.
    gripper = [row[-1] if row else 0.0 for row in sliced]
    dst.write_text(json.dumps(gripper))
    print(f"[gripper] {len(gripper)} samples -> {dst}")


def generate_sprite(src_mp4: Path, dst_png: Path) -> None:
    """Use ffmpeg to extract a frame per 0.5s, tile into one horizontal sprite-sheet."""
    subprocess.run([
        "ffmpeg", "-y", "-i", str(src_mp4),
        "-vf", f"fps={SPRITE_FPS},scale={SPRITE_W}:{SPRITE_H},tile={TRIM_SECONDS*SPRITE_FPS}x1",
        "-frames:v", "1", str(dst_png),
    ], check=True, capture_output=True)
    print(f"[sprite] {dst_png}")


def write_notice(dst: Path) -> None:
    dst.write_text("""# DROID demo episode — attribution

Source: cadene/droid_100 on HuggingFace Hub
License: CC-BY-4.0 (https://creativecommons.org/licenses/by/4.0/)
Episode: 0
Camera: observation.images.exterior_image_1_left
Trim: first {trim}s, H.264 CRF 23, audio stripped

This asset is used solely for demonstrating the Xingju embodied-AI annotation
section. No derivative model is trained on it. Original DROID dataset credits:
arxiv 2403.12945 and the DROID team.
""".format(trim=TRIM_SECONDS))


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--source-episode", type=int, default=0)
    p.add_argument("--probe-only", action="store_true")
    args = p.parse_args()

    if args.probe_only:
        probe(args)
        return

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    mp4_src, pq_src = download(args.source_episode)
    mp4_dst = OUT_DIR / "demo_episode.mp4"
    n_frames = trim_video(mp4_src, mp4_dst)
    print(f"[trim] {n_frames} frames -> {mp4_dst} ({mp4_dst.stat().st_size // 1024} KB)")
    extract_gripper(pq_src, n_frames, OUT_DIR / "demo_episode.gripper.json")
    generate_sprite(mp4_dst, OUT_DIR / "sprite.png")
    write_notice(OUT_DIR / "NOTICE.md")
    print("[done]")


if __name__ == "__main__":
    main()
