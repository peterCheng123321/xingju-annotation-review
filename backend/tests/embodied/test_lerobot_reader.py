"""Tests for api.embodied.lerobot_reader against the synthetic fixture."""
from __future__ import annotations

import pytest

from api.embodied.lerobot_reader import (
    EpisodeMeta,
    get_episode_meta,
    list_episodes,
)
from tests.embodied.fixtures import build_synthetic_lerobot_dataset


def test_list_episodes_returns_all_with_correct_meta(tmp_path):
    root = build_synthetic_lerobot_dataset(tmp_path, n_episodes=2, fps=10)
    eps = list_episodes(root)
    assert [e.episode_index for e in eps] == [0, 1]
    assert all(isinstance(e, EpisodeMeta) for e in eps)

    e0 = eps[0]
    assert e0.fps == 10.0
    assert e0.length == 8
    assert e0.task == "pick up the cube"
    assert e0.camera_keys == ["observation.images.exterior_image_1_left"]
    # Offsets into the concatenated data parquet for episode 0.
    assert e0.dataset_from_index == 0
    assert e0.dataset_to_index == 8
    # Per-episode video seek window (seconds) for the primary camera.
    assert e0.from_timestamp == 0.0
    assert e0.to_timestamp == pytest.approx(0.8)

    e1 = eps[1]
    assert e1.episode_index == 1
    assert e1.dataset_from_index == 8
    assert e1.dataset_to_index == 16
    assert e1.from_timestamp == pytest.approx(0.8)


def test_get_episode_meta_single(tmp_path):
    root = build_synthetic_lerobot_dataset(tmp_path, n_episodes=2, fps=10)
    e = get_episode_meta(root, 1)
    assert isinstance(e, EpisodeMeta)
    assert e.episode_index == 1
    assert e.task == "pick up the cube"
    assert e.camera_keys == ["observation.images.exterior_image_1_left"]


def test_get_episode_meta_not_found_raises(tmp_path):
    root = build_synthetic_lerobot_dataset(tmp_path, n_episodes=2, fps=10)
    with pytest.raises(IndexError):
        get_episode_meta(root, 99)
