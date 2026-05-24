"""Embodied-AI sub-task annotation endpoints.

POST /api/embodied/segments  — full-replace write of a labeler's segment list
GET  /api/embodied/segments  — read current segments for an episode+annotator pair

Output path mirrors a LeRobot dataset:
  <DATA_ROOT>/<episode_id>/meta/annotations/<annotator_id>/subtask_segments.v1.jsonl
where DATA_ROOT defaults to backend/data/embodied/ and is overridable via the
XINGJU_EMBODIED_DATA_ROOT env var (used by tests to redirect to tmp_path).
"""
from __future__ import annotations

import os
from pathlib import Path
from uuid import UUID

from fastapi import APIRouter, Query
from pydantic import BaseModel, Field

from .schema import SubtaskSegment


router = APIRouter(prefix="/api/embodied", tags=["embodied"])


def _data_root() -> Path:
    return Path(os.environ.get(
        "XINGJU_EMBODIED_DATA_ROOT",
        Path(__file__).resolve().parents[2] / "data" / "embodied",
    ))


def _segments_path(episode_id: str, annotator_id: UUID) -> Path:
    return _data_root() / episode_id / "meta" / "annotations" / str(annotator_id) / "subtask_segments.v1.jsonl"


class SegmentsRequest(BaseModel):
    episode_id: str = Field(min_length=1, pattern=r"^[A-Za-z0-9_-]+$")
    annotator_id: UUID
    segments: list[SubtaskSegment]


class SegmentsResponse(BaseModel):
    written: int
    path: str


@router.post("/segments", response_model=SegmentsResponse)
def post_segments(req: SegmentsRequest) -> SegmentsResponse:
    out = _segments_path(req.episode_id, req.annotator_id)
    out.parent.mkdir(parents=True, exist_ok=True)
    # Atomic write: serialize to a sibling .tmp, fsync to flush the page cache,
    # then os.replace into place. os.replace is atomic on POSIX, so a crash
    # mid-write (process kill, OOM, disk-full at flush) leaves the previous
    # file intact rather than truncated/empty. Mitigates the documented
    # truncate-and-die hazard when auto-save fires from multiple tabs.
    tmp = out.with_suffix(out.suffix + ".tmp")
    try:
        with tmp.open("w") as f:
            for seg in req.segments:
                f.write(seg.model_dump_json() + "\n")
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, out)
    except Exception:
        # Best-effort cleanup of the partial temp file; re-raise so FastAPI
        # surfaces the failure to the caller rather than masking it.
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass
        raise
    return SegmentsResponse(written=len(req.segments), path=str(out))


@router.get("/segments", response_model=list[SubtaskSegment])
def get_segments(
    episode_id: str = Query(..., min_length=1, pattern=r"^[A-Za-z0-9_-]+$"),
    annotator_id: UUID = Query(...),
) -> list[SubtaskSegment]:
    path = _segments_path(episode_id, annotator_id)
    if not path.exists():
        return []
    out: list[SubtaskSegment] = []
    with path.open() as f:
        for line in f:
            line = line.strip()
            if line:
                out.append(SubtaskSegment.model_validate_json(line))
    return out
