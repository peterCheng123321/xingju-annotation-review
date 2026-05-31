# Data attribution — ml/data/pusht

Source: **[`lerobot/pusht`](https://huggingface.co/datasets/lerobot/pusht)** on the Hugging Face Hub
(LeRobot project, redistributed under the LeRobot dataset terms). The PushT task originates from the
Diffusion Policy / IBC line of work (Chi et al.); LeRobot repackages it in the standard LeRobot dataset
format.

Downloaded here (videos intentionally omitted): the metadata (`meta/info.json`, `meta/stats.json`,
`meta/tasks.parquet`, `meta/episodes/...`) and the single frame-data parquet
(`data/chunk-000/file-000.parquet`) — 206 episodes / 25,650 frames of `observation.state` + `action`,
≈0.8 MB total.

Used **solely** to demonstrate that this platform can ingest real open robot-trajectory data and train a
model on it. No production model is trained or distributed from it. If redistributing, retain the
upstream `lerobot/pusht` attribution and license.
