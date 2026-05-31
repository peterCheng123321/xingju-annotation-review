import os, sys, tempfile, json, shutil
from pathlib import Path
sys.path.insert(0, "/Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform/backend")
DATA_ROOT = tempfile.mkdtemp(prefix="data_qa3_")
os.environ['XINGJU_EMBODIED_PLATFORM_DATA_ROOT'] = DATA_ROOT
os.environ['XINGJU_EMBODIED_PLATFORM_AUTH_SECRET'] = 'debug-secret'
os.environ['XINGJU_EMBODIED_PLATFORM_LOGIN_PASSCODE'] = 'debug-pass'
from fastapi.testclient import TestClient
from api.main import app
from api.embodied_platform.routes import sign_principal, register_validation_handlers
register_validation_handlers(app)
c = TestClient(app)
def H(role, actor='dbg'):
    return {'X-Embodied-Role': role, 'X-Embodied-Actor': actor, 'X-Embodied-Signature': sign_principal(actor, role)}
P = "/api/embodied-platform"

FIX_SRC = Path("/Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform/backend/tests/embodied_platform/fixtures/lerobot_demo")
GOOD = Path(DATA_ROOT)/"good"; shutil.copytree(FIX_SRC, GOOD)

# 1) Create dataset 'dup-ds'
c.post(f"{P}/datasets", json={"name":"dup-ds","modality":"action","robot_type":"r","storage_uri":"s3://m/1"}, headers=H("data_manager"))
# 2) Manually add an episode whose episode_id COLLIDES with what lerobot materialization produces,
#    referencing the dataset by NAME (the natural thing a UI does — POST /episodes takes a free dataset_id).
c.post(f"{P}/episodes", json={"dataset_id":"dup-ds","episode_id":"episode_000000","frame_count":99}, headers=H("data_manager"))
# 3) Import the lerobot dir into 'dup-ds' -> materialization produces episode_000000..2
r = c.post(f"{P}/imports", json={"source_uri":str(GOOD),"dataset_name":"dup-ds","format":"lerobot"}, headers=H("data_manager"))
print("[import]", r.status_code, r.json().get("message"))

ds = next(d for d in c.get(f"{P}/datasets").json() if d["name"]=="dup-ds")
eps = c.get(f"{P}/episodes").json()
# episodes referencing dup-ds either by name or canonical id
related = [e for e in eps if e["dataset_id"] in (ds["id"], ds["name"])]
ids = [e["episode_id"] for e in related]
print("episode_000000 occurrences across the dataset:", ids.count("episode_000000"))
print("all episode_ids related to dup-ds:", sorted(ids))
print("dataset.episode_count field:", ds["episode_count"], "| distinct related episode rows:", len(related))
# Is there a duplicate episode_id within the same logical dataset?
dups = [x for x in set(ids) if ids.count(x)>1]
print("DUPLICATE episode_ids within same logical dataset:", dups)
print("DONE")
