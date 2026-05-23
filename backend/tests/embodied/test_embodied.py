"""Tests for embodied-AI sub-task segment annotation."""
from __future__ import annotations

from uuid import uuid4

import pytest
from pydantic import ValidationError

from api.embodied.schema import SubtaskSegment


class TestSubtaskSegmentSchema:
    def test_valid_segment_constructs(self):
        s = SubtaskSegment(
            annotator_id=uuid4(),
            episode_index=0,
            start_frame=10,
            end_frame=50,
            skill_id="reach",
        )
        assert s.start_frame == 10
        assert s.end_frame == 50
        assert s.success is None  # new optional field

    def test_end_frame_must_exceed_start(self):
        with pytest.raises(ValidationError, match="start_frame.*must be < end_frame"):
            SubtaskSegment(
                annotator_id=uuid4(),
                episode_index=0,
                start_frame=50,
                end_frame=50,  # equal is invalid
                skill_id="reach",
            )

    def test_success_flag_round_trips(self):
        s = SubtaskSegment(
            annotator_id=uuid4(),
            episode_index=0,
            start_frame=0,
            end_frame=10,
            skill_id="grasp",
            success=True,
        )
        assert s.success is True
        s2 = SubtaskSegment.model_validate_json(s.model_dump_json())
        assert s2.success is True
