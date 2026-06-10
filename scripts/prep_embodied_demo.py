"""One-time: pull a DROID front-camera MP4 + gripper proprio from lerobot/droid_100,
trim to ~15s, generate thumbnail sprite, write to assets/embodied/.

Usage:
    python scripts/prep_embodied_demo.py --source-episode 0
    python scripts/prep_embodied_demo.py --probe-only   # dry-run, prints plan
"""
from __future__ import annotations

import argparse
import json
import math
import shutil
import subprocess
import sys
from pathlib import Path


REPO_ID = "lerobot/droid_100"
OUT_DIR = Path(__file__).resolve().parents[1] / "assets" / "embodied"
TRIM_SECONDS = 15
SPRITE_FPS = 2  # one thumb per 0.5s
SPRITE_W, SPRITE_H = 128, 72

# v3.0 combined-file layout. The whole dataset is concatenated into one mp4 per camera
# and one parquet for proprio. Per-episode offsets live in meta/episodes/*.parquet.
VIDEO_KEY = "observation.images.exterior_image_1_left"


def _video_filename(episode: int) -> str:
    # lerobot/droid_100 stores all 100 episodes in one combined mp4 per camera.
    # The episode argument is informational; we seek inside the combined file at trim time.
    return f"videos/{VIDEO_KEY}/chunk-000/file-000.mp4"


def _parquet_filename(episode: int) -> str:
    # All 100 episodes' proprio rows live in one combined parquet.
    return "data/chunk-000/file-000.parquet"


def _episodes_meta_filename() -> str:
    return "meta/episodes/chunk-000/file-000.parquet"


def _episode_meta(episode: int) -> dict:
    """Look up one episode's row in meta/episodes/*.parquet.

    Returns a dict with: from_timestamp, to_timestamp (video seek/duration in seconds),
    dataset_from_index, dataset_to_index (row slice into the combined data parquet),
    length (frame count), task (first task string).
    """
    from huggingface_hub import hf_hub_download
    import pyarrow.parquet as pq_lib

    eps_path = hf_hub_download(REPO_ID, _episodes_meta_filename(), repo_type="dataset")
    cols = [
        "episode_index",
        "dataset_from_index",
        "dataset_to_index",
        "length",
        f"videos/{VIDEO_KEY}/from_timestamp",
        f"videos/{VIDEO_KEY}/to_timestamp",
        "tasks",
    ]
    t = pq_lib.read_table(eps_path, columns=cols)
    ep_col = t["episode_index"].to_pylist()
    try:
        i = ep_col.index(episode)
    except ValueError:
        raise IndexError(f"Episode {episode} not found in {_episodes_meta_filename()}")
    tasks = t["tasks"][i].as_py() or []
    return {
        "episode_index": ep_col[i],
        "from_timestamp": float(t[f"videos/{VIDEO_KEY}/from_timestamp"][i].as_py()),
        "to_timestamp": float(t[f"videos/{VIDEO_KEY}/to_timestamp"][i].as_py()),
        "dataset_from_index": int(t["dataset_from_index"][i].as_py()),
        "dataset_to_index": int(t["dataset_to_index"][i].as_py()),
        "length": int(t["length"][i].as_py()),
        "task": tasks[0] if tasks else "",
    }


def probe(args) -> None:
    print(f"[probe] would download from {REPO_ID}:")
    print(f"        - {_video_filename(args.source_episode)}  (combined mp4, ~175 MB)")
    print(f"        - {_parquet_filename(args.source_episode)}  (combined parquet)")
    print(f"        - {_episodes_meta_filename()}  (episode index, small)")
    print(f"        - meta/info.json  (schema)")
    print(f"[probe] would look up episode {args.source_episode}'s from_timestamp/to_timestamp,")
    print(f"        then ffmpeg-seek into the combined mp4 for up to {TRIM_SECONDS}s")
    print(f"[probe] would slice combined parquet by [dataset_from_index:dataset_to_index],")
    print(f"        extract observation.state gripper dim (last column), write JSON")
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


def trim_video(src: Path, dst: Path, episode: int) -> int:
    """Re-encode src to dst, seeking to episode start, capped at min(TRIM_SECONDS, episode_length).
    Returns frame count of dst."""
    if not shutil.which("ffmpeg"):
        print("ERROR: ffmpeg not on PATH (brew install ffmpeg)", file=sys.stderr)
        sys.exit(1)

    meta = _episode_meta(episode)
    seek_seconds = meta["from_timestamp"]
    episode_seconds = meta["to_timestamp"] - meta["from_timestamp"]
    trim_seconds = min(float(TRIM_SECONDS), episode_seconds)

    print(f"[trim] episode {episode}: from_ts={seek_seconds:.3f}s to_ts={meta['to_timestamp']:.3f}s "
          f"length={meta['length']} frames -> seek={seek_seconds:.3f}s for {trim_seconds:.3f}s")
    if episode_seconds < TRIM_SECONDS:
        print(f"[trim] note: episode only {episode_seconds:.2f}s, shorter than TRIM_SECONDS={TRIM_SECONDS}")

    dst.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run([
        "ffmpeg", "-y", "-ss", f"{seek_seconds:.3f}", "-i", str(src),
        "-t", f"{trim_seconds:.3f}",
        "-c:v", "libx264", "-crf", "23", "-preset", "slow", "-an", str(dst),
    ], check=True, capture_output=True)
    # Count frames in dst
    res = subprocess.run([
        "ffprobe", "-v", "0", "-select_streams", "v:0", "-count_frames",
        "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", str(dst),
    ], check=True, capture_output=True, text=True)
    return int(res.stdout.strip())


def extract_gripper(pq: Path, episode: int, dst: Path) -> None:
    """Read observation.state from the combined parquet, slice to one episode's
    rows via dataset_from_index/dataset_to_index, extract gripper dim (last column),
    cap to ~TRIM_SECONDS at nominal fps, write JSON."""
    try:
        import pyarrow.parquet as pq_lib
    except ImportError:
        print("ERROR: pip install pyarrow", file=sys.stderr)
        sys.exit(1)
    meta = _episode_meta(episode)
    t = pq_lib.read_table(pq, columns=["observation.state"])
    state = t["observation.state"].to_pylist()  # list[list[float]]
    sliced = state[meta["dataset_from_index"]:meta["dataset_to_index"]]
    # Gripper dim: DROID's observation.state schema is [...joint..., gripper_position].
    # v3.0 names columns motor_0..motor_6 generically; we rely on the DROID convention
    # that index -1 is the gripper. Visual confirmation on episode 0: last dim ranges
    # 0.0 -> ~0.8 (open -> closed), consistent with gripper behavior.
    gripper = [row[-1] if row else 0.0 for row in sliced]
    # Cap to the trimmed-mp4 length. Nominal fps from info.json is 15.
    max_frames = int(TRIM_SECONDS * 15 + 5)  # +5 slack
    gripper = gripper[:max_frames]
    dst.write_text(json.dumps(gripper))
    print(f"[gripper] {len(gripper)} samples (of {len(sliced)} ep frames) -> {dst}")


def generate_sprite(src_mp4: Path, dst_png: Path) -> None:
    """Use ffmpeg to extract a frame per 0.5s, tile into one horizontal sprite-sheet."""
    # Tile count from the ACTUAL clip duration, not TRIM_SECONDS — an episode
    # shorter than the trim cap yields fewer frames than a fixed
    # TRIM_SECONDS*SPRITE_FPS grid expects, mis-tiling the sheet (same bug
    # episode_materializer._generate_sprite fixed with ceil(duration * fps)).
    res = subprocess.run([
        "ffprobe", "-v", "0", "-show_entries", "format=duration",
        "-of", "csv=p=0", str(src_mp4),
    ], check=True, capture_output=True, text=True)
    duration = float(res.stdout.strip())
    n_tiles = max(1, math.ceil(duration * SPRITE_FPS))
    subprocess.run([
        "ffmpeg", "-y", "-i", str(src_mp4),
        "-vf", f"fps={SPRITE_FPS},scale={SPRITE_W}:{SPRITE_H},tile={n_tiles}x1",
        "-frames:v", "1", str(dst_png),
    ], check=True, capture_output=True)
    print(f"[sprite] {n_tiles} tiles -> {dst_png}")


def write_notice(dst: Path) -> None:
    dst.write_text("""# DROID demo episode — attribution

Source: lerobot/droid_100 on HuggingFace Hub
Underlying dataset: DROID (Stanford / UC Berkeley / TRI, arxiv 2403.12945)
License: MIT (lerobot/droid_100 redistribution); DROID itself is CC-BY-4.0
Layout: LeRobot v3.0 combined-file (one mp4 + one parquet per chunk)
Episode: 0
Camera: observation.images.exterior_image_1_left
Trim: first {trim}s of episode 0 (or full episode if shorter), H.264 CRF 23, audio stripped

This asset is used solely for demonstrating the Xingju embodied-AI annotation
section. No derivative model is trained on it.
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
    n_frames = trim_video(mp4_src, mp4_dst, args.source_episode)
    print(f"[trim] {n_frames} frames -> {mp4_dst} ({mp4_dst.stat().st_size // 1024} KB)")
    extract_gripper(pq_src, args.source_episode, OUT_DIR / "demo_episode.gripper.json")
    generate_sprite(mp4_dst, OUT_DIR / "sprite.png")
    write_notice(OUT_DIR / "NOTICE.md")
    print("[done]")


if __name__ == "__main__":
    main()
