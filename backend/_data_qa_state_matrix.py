import os, sys, tempfile, json, shutil
from pathlib import Path
sys.path.insert(0, "/Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform/backend")
DATA_ROOT = tempfile.mkdtemp(prefix="data_sm_")
os.environ['XINGJU_EMBODIED_PLATFORM_DATA_ROOT'] = DATA_ROOT
os.environ['XINGJU_EMBODIED_PLATFORM_AUTH_SECRET'] = 'debug-secret'
os.environ['XINGJU_EMBODIED_PLATFORM_LOGIN_PASSCODE'] = 'debug-pass'
from fastapi.testclient import TestClient
from api.main import app
from api.embodied_platform.routes import sign_principal, register_validation_handlers, JOB_TRANSITIONS
register_validation_handlers(app)
c = TestClient(app)
def H(role='data_manager', actor='dbg'):
    return {'X-Embodied-Role': role, 'X-Embodied-Actor': actor, 'X-Embodied-Signature': sign_principal(actor, role)}
P="/api/embodied-platform"
FIX_SRC = Path("/Users/peter/.config/superpowers/worktrees/projects/codex-embodied-platform/backend/tests/embodied_platform/fixtures/lerobot_demo")
GOOD = Path(DATA_ROOT)/"good"; shutil.copytree(FIX_SRC, GOOD)
BAD = Path(DATA_ROOT)/"bad"; (BAD/"meta").mkdir(parents=True); (BAD/"meta"/"info.json").write_text("{x"); (BAD/"meta"/"episodes.jsonl").write_text("")

STATES=["queued","running","succeeded","failed","cancelled"]

# Helper: create an import job and force it into a target current-state via legal path.
# Legal reachability from POST(succeeded or failed):
#  succeeded  : POST good
#  failed     : POST bad
#  queued     : failed->queued
#  running    : failed->queued->running
#  cancelled  : failed->queued->cancelled
def make_job(target):
    if target=="succeeded":
        return c.post(f"{P}/imports", json={"source_uri":str(GOOD),"dataset_name":f"d_{target}_{os.urandom(3).hex()}","format":"lerobot"}, headers=H()).json()["id"]
    jid = c.post(f"{P}/imports", json={"source_uri":str(BAD),"dataset_name":f"d_{target}_{os.urandom(3).hex()}","format":"lerobot"}, headers=H()).json()["id"]
    if target=="failed":
        return jid
    c.patch(f"{P}/imports/{jid}/status", json={"status":"queued"}, headers=H())  # failed->queued
    if target=="queued":
        return jid
    if target=="running":
        c.patch(f"{P}/imports/{jid}/status", json={"status":"running"}, headers=H())
        return jid
    if target=="cancelled":
        c.patch(f"{P}/imports/{jid}/status", json={"status":"cancelled"}, headers=H())
        return jid

print("FULL 5x5 TRANSITION MATRIX (PATCH /imports/{id}/status)")
print("legal-per-JOB_TRANSITIONS = expected 200; same-state = 200 (no-op); else expected 409")
rows=[]
for cur in STATES:
    for nxt in STATES:
        jid = make_job(cur)
        # confirm we actually reached cur
        actual_cur = next(j["status"] for j in c.get(f"{P}/imports").json() if j["id"]==jid)
        assert actual_cur==cur, f"setup failed: wanted {cur} got {actual_cur}"
        r = c.patch(f"{P}/imports/{jid}/status", json={"status":nxt}, headers=H())
        same = (cur==nxt)
        legal = nxt in JOB_TRANSITIONS.get(cur,set())
        expected = 200 if (same or legal) else 409
        ok = r.status_code==expected
        rows.append((cur,nxt,r.status_code,expected,ok))
        flag = "OK" if ok else "!!MISMATCH!!"
        kind = "same-noop" if same else ("legal" if legal else "illegal")
        print(f"  {cur:>9} -> {nxt:<9} [{kind:>9}] got {r.status_code} exp {expected} {flag}")
mismatches=[r for r in rows if not r[4]]
print(f"\nMatrix cells: {len(rows)}  mismatches: {len(mismatches)}")
if mismatches: print("MISMATCHES:", mismatches)

print("\n=== OPTIONAL: cross-dataset reuse via storage_uri -> misleading success message? ===")
# Create dataset 'orig' with storage_uri == the lerobot path.
ingest_path = str(Path(GOOD).resolve())
c.post(f"{P}/datasets", json={"name":"orig","modality":"action","robot_type":"r","storage_uri":ingest_path}, headers=H())
# Import with a DIFFERENT dataset_name 'brandnew' but same source -> ingest.dataset_path matches orig.storage_uri.
r=c.post(f"{P}/imports", json={"source_uri":str(GOOD),"dataset_name":"brandnew","format":"lerobot"}, headers=H())
print("  import resp:", r.status_code, r.json().get("message"))
dss=c.get(f"{P}/datasets").json()
print("  'brandnew' dataset exists?", any(d["name"]=="brandnew" for d in dss))
orig=next(d for d in dss if d["name"]=="orig")
print("  'orig' episode_count now:", orig["episode_count"], "(episodes landed here, but message said 'into brandnew')")
print("DONE")
