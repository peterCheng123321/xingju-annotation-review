import os, sys, tempfile, json, shutil
from pathlib import Path
sys.path.insert(0, "/Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform/backend")
DATA_ROOT = tempfile.mkdtemp(prefix="data_opt_")
os.environ['XINGJU_EMBODIED_PLATFORM_DATA_ROOT'] = DATA_ROOT
os.environ['XINGJU_EMBODIED_PLATFORM_AUTH_SECRET'] = 'debug-secret'
os.environ['XINGJU_EMBODIED_PLATFORM_LOGIN_PASSCODE'] = 'debug-pass'
from fastapi.testclient import TestClient
from api.main import app
from api.embodied_platform.routes import sign_principal, register_validation_handlers
register_validation_handlers(app)
c = TestClient(app)
def H(role='data_manager', actor='dbg'):
    return {'X-Embodied-Role': role, 'X-Embodied-Actor': actor, 'X-Embodied-Signature': sign_principal(actor, role)}
P="/api/embodied-platform"
FIX_SRC = Path("/Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform/backend/tests/embodied_platform/fixtures/lerobot_demo")
GOOD = Path(DATA_ROOT)/"good"; shutil.copytree(FIX_SRC, GOOD)

# The ingest dataset_path is the RESOLVED root. On macOS /tmp -> /private/tmp.
import os.path
resolved = str(Path(GOOD).resolve())
print("resolved ingest path:", resolved)
# 1) create dataset 'orig' whose storage_uri == resolved ingest path
r=c.post(f"{P}/datasets", json={"name":"orig","modality":"action","robot_type":"r","storage_uri":resolved}, headers=H())
print("create orig:", r.status_code, r.json().get("storage_uri"))
# 2) import with DIFFERENT name 'brandnew' but same source dir
r=c.post(f"{P}/imports", json={"source_uri":str(GOOD),"dataset_name":"brandnew","format":"lerobot"}, headers=H())
print("import msg:", r.json().get("message"), "| status:", r.json().get("status"))
dss=c.get(f"{P}/datasets").json()
print("dataset names present:", [d["name"] for d in dss])
print("brandnew exists?", any(d["name"]=="brandnew" for d in dss))
orig=[d for d in dss if d["name"]=="orig"]
if orig:
    print("orig episode_count:", orig[0]["episode_count"], "<- episodes actually landed here despite message naming 'brandnew'")
print("DONE")
