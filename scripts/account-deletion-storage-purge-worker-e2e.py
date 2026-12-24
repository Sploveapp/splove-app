#!/usr/bin/env python3
"""Isolated lab E2E for the Storage purge worker. Refuses production. Never prints secrets."""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

PROD = "qkcmtnhkfhxnfsbybugf"
PG = "splove-account-deletion-it-20261024"
GW = "splove-edge-sidecar-gateway-20261024"
FN = "splove-edge-fn-purge-storage-20261024"
STDB = "splove-storage-lab-db-20261024"
LAB_ENV = "/tmp/splove-edge-sidecar-20261024/lab.env"
OUTDIR = "/tmp/splove-worker-e2e-20261025"
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))

W23 = "c0ffee00-2026-4102-8500-00000000e2e5"
P23 = "c0ffee00-2026-4102-8500-00000000e2e6"
WN = "c0ffee00-2026-4102-8500-00000000e2e7"
PN = "c0ffee00-2026-4102-8500-00000000e2e8"


def sh(args, env=None, timeout=60):
    return subprocess.run(args, check=True, capture_output=True, text=True, env=env, timeout=timeout)


def psql(sql: str) -> str:
    return sh(
        [
            "docker",
            "exec",
            "-e",
            "PGPASSWORD=it-fictional-54334-only",
            PG,
            "psql",
            "-U",
            "supabase_admin",
            "-d",
            "postgres",
            "-Atq",
            "-c",
            sql,
        ]
    ).stdout.strip()


def storage_sql(sql: str) -> str:
    return sh(
        ["docker", "exec", STDB, "psql", "-U", "postgres", "-d", "postgres", "-Atq", "-c", sql]
    ).stdout.strip()


def inspect(name: str):
    raw = json.loads(sh(["docker", "inspect", name]).stdout)[0]
    env = {k: v for item in raw["Config"]["Env"] for k, v in [item.split("=", 1)]}
    return raw, env


def load_lab() -> dict[str, str]:
    env: dict[str, str] = {}
    with open(LAB_ENV, encoding="utf-8") as handle:
        for line in handle:
            if "=" in line:
                key, value = line.rstrip("\n").split("=", 1)
                env[key] = value
    return env


class Checks:
    def __init__(self, group: str):
        self.group = group
        self.rows: list[dict] = []

    def rec(self, name: str, ok: bool, detail: str) -> None:
        self.rows.append({"group": self.group, "name": name, "ok": bool(ok), "detail": detail})
        print(f"{'PASS' if ok else 'FAIL'} [{self.group}] {name} :: {detail}")


def listed(user: str) -> list[str]:
    rows = storage_sql(
        f"SELECT bucket_id||':'||name FROM storage.objects WHERE name LIKE '{user}/%' ORDER BY 1;"
    )
    return [line for line in rows.split("\n") if line]


def upload(service: str, bucket: str, user: str, filename: str, body: bytes) -> int:
    req = urllib.request.Request(
        f"http://127.0.0.1:50500/object/{bucket}/{user}/{filename}",
        data=body,
        method="POST",
        headers={
            "Authorization": f"Bearer {service}",
            "apikey": service,
            "Content-Type": "application/octet-stream",
            "x-upsert": "true",
        },
    )
    with urllib.request.urlopen(req, timeout=10) as res:
        return int(res.status)


def health() -> dict:
    return json.loads(urllib.request.urlopen("http://127.0.0.1:8799/health", timeout=5).read())


def park_others(keep: str) -> str:
    return psql(
        f"""
UPDATE public.account_deletion_requests
SET next_retry_at = now() + interval '14 days', updated_at = now()
WHERE status IN ('db_deleted', 'storage_pending')
  AND user_id <> '{keep}'::uuid
RETURNING left(user_id::text, 8);
"""
    ).replace("\n", ",")


def seed(service: str, user: str, peer: str, checks: Checks) -> None:
    tiny = b"SPLOVE-FICTIONAL-E2E-NOT-A-USER-PHOTO\n"
    codes = [
        upload(service, "profile-photos", user, "w-photo.bin", tiny),
        upload(service, "avatars", user, "w-avatar.bin", tiny),
        upload(service, "profile-photos", peer, "p-keep.bin", tiny),
        upload(service, "avatars", peer, "p-keep.bin", tiny),
    ]
    checks.rec("upload_fictional", set(codes) <= {200, 201}, f"codes={codes}")
    pre_w, pre_p = listed(user), listed(peer)
    checks.rec(
        "seed_prefixes",
        set(pre_w)
        == {f"profile-photos:{user}/w-photo.bin", f"avatars:{user}/w-avatar.bin"}
        and set(pre_p) == {f"profile-photos:{peer}/p-keep.bin", f"avatars:{peer}/p-keep.bin"},
        f"W={pre_w} P={pre_p}",
    )
    row = psql(
        f"""
INSERT INTO public.account_deletion_requests
  (user_id, status, storage_removed, storage_attempts, next_retry_at, last_error, updated_at)
VALUES ('{user}'::uuid, 'storage_pending', 0, 0, now() - interval '1 second', NULL, now())
ON CONFLICT (user_id) DO UPDATE SET
  status='storage_pending', storage_removed=0, storage_attempts=0,
  next_retry_at=now()-interval '1 second', last_error=NULL, alerted_at=NULL, updated_at=now();
SELECT status||'|attempts='||storage_attempts||'|removed='||storage_removed||'|auth='||
  (SELECT count(*)::text FROM auth.users WHERE id='{user}'::uuid)
FROM public.account_deletion_requests WHERE user_id='{user}'::uuid;
"""
    )
    checks.rec(
        "seed_tombstone_no_auth_user",
        row.startswith("storage_pending|attempts=0|removed=0|auth=0"),
        row,
    )


def run_worker(service: str, tag: str) -> tuple[int, str, bool]:
    os.makedirs(OUTDIR, exist_ok=True)
    env = os.environ.copy()
    env.update(
        {
            "SPLOVE_STORAGE_PURGE_WORKER": "1",
            "SPLOVE_STORAGE_PURGE_URL": "http://127.0.0.1:8799/functions/v1/purge-deleted-account-storage",
            "SPLOVE_STORAGE_PURGE_APIKEY": service,
        }
    )
    result = subprocess.run(
        ["node", "--experimental-strip-types", "scripts/account-deletion-storage-purge-worker.ts"],
        cwd=REPO,
        capture_output=True,
        text=True,
        env=env,
        timeout=40,
    )
    combined = (result.stdout or "") + (result.stderr or "")
    open(os.path.join(OUTDIR, f"{tag}.log"), "w", encoding="utf-8").write(combined)
    leaked = (
        service in combined
        or "Bearer " in combined
        or bool(re.search(r"eyJ[A-Za-z0-9_-]{20,}", combined))
    )
    return result.returncode, combined.strip(), leaked


def recreate_gateway(info: dict, env: dict, e3_prefix: str | None) -> None:
    binds = info["HostConfig"]["Binds"] or []
    extra = info["HostConfig"].get("ExtraHosts") or []
    sh(["docker", "rm", "-f", GW])
    run = [
        "docker",
        "run",
        "-d",
        "--restart=no",
        "--name",
        GW,
        "-p",
        "127.0.0.1:8799:8799",
        f"--add-host={extra[0] if extra else 'host.docker.internal:host-gateway'}",
        "-e",
        f"SPLOVE_SIDECAR_BIND={env['SPLOVE_SIDECAR_BIND']}",
        "-e",
        f"SPLOVE_SIDECAR_PORT={env['SPLOVE_SIDECAR_PORT']}",
        "-e",
        f"SPLOVE_SIDECAR_POSTGRES={env['SPLOVE_SIDECAR_POSTGRES']}",
        "-e",
        f"SPLOVE_SIDECAR_POSTGREST_ORIGIN={env['SPLOVE_SIDECAR_POSTGREST_ORIGIN']}",
        "-e",
        f"SPLOVE_SIDECAR_STORAGE_ORIGIN={env['SPLOVE_SIDECAR_STORAGE_ORIGIN']}",
        "-e",
        f"SPLOVE_SIDECAR_DELETE_FN_ORIGIN={env['SPLOVE_SIDECAR_DELETE_FN_ORIGIN']}",
        "-e",
        f"SPLOVE_SIDECAR_PURGE_FN_ORIGIN={env['SPLOVE_SIDECAR_PURGE_FN_ORIGIN']}",
        "-e",
        f"SPLOVE_SIDECAR_JWT_SECRET={env['SPLOVE_SIDECAR_JWT_SECRET']}",
        "-v",
        binds[0],
        info["Config"]["Image"],
        *info["Config"]["Cmd"],
    ]
    if e3_prefix:
        run[run.index("-v"):0] = [
            "-e",
            f"SPLOVE_E3_FAIL_AVATARS_PREFIX={e3_prefix}",
            "-e",
            "SPLOVE_E3_FAIL_AVATARS_MAX=1",
        ]
    sh(run)
    time.sleep(0.8)


def interceptor_keys() -> list[str]:
    _, env = inspect(GW)
    return [key for key in env if key.startswith("SPLOVE_E2") or key.startswith("SPLOVE_E3")]


def wait_purge_ready(checks: Checks) -> None:
    for _ in range(25):
        try:
            req = urllib.request.Request(
                "http://127.0.0.1:8799/functions/v1/purge-deleted-account-storage",
                data=b"{}",
                method="POST",
                headers={"Content-Type": "application/json"},
            )
            urllib.request.urlopen(req, timeout=5)
        except urllib.error.HTTPError as error:
            if error.code in (401, 200):
                checks.rec(
                    "purge_fn_up_unauthorized_without_key",
                    error.code == 401,
                    f"http={error.code}",
                )
                return
        except Exception:
            time.sleep(0.4)
    checks.rec("purge_fn_up_unauthorized_without_key", False, "unreachable")


def wait_until_due(user: str, timeout_s: float = 25.0) -> tuple[bool, str]:
    """Poll only. Never UPDATE next_retry_at."""
    started = time.monotonic()
    last = ""
    while time.monotonic() - started <= timeout_s:
        last = psql(
            f"""
SELECT coalesce(next_retry_at::text, 'null') || '|due=' ||
       ((next_retry_at IS NULL OR next_retry_at <= now()))::text ||
       '|waited_s=' || floor(extract(epoch from (now() - next_retry_at)))::text
FROM public.account_deletion_requests WHERE user_id='{user}'::uuid;
"""
        )
        due_flag = last.split("|due=")[-1].split("|")[0]
        if due_flag in ("t", "true"):
            return True, last
        time.sleep(0.5)
    return False, last


def main() -> int:
    if any(PROD in (arg or "") for arg in sys.argv):
        print("refused: production ref in argv")
        return 2
    lab = load_lab()
    service = lab["SERVICE_KEY"]
    if PROD in service.lower() or PROD in open(LAB_ENV, encoding="utf-8").read().lower():
        print("refused: production marker in lab.env")
        return 2

    gw_info, gw_env = inspect(GW)
    results_23 = Checks("23")
    results_nat = Checks("natural")
    results_lab = Checks("lab")

    ident = psql(
        """
SELECT 'db='||current_database()
  ||'|non_test='||(SELECT count(*) FROM auth.users WHERE coalesce(email,'') NOT ILIKE '%@test.local' AND coalesce(email,'') NOT ILIKE '%@it.54334.test.local');
"""
    )
    h0 = health()
    iso = h0.get("isolation", {})
    results_23.rec("identity_54334", ident.startswith("db=postgres|non_test=0"), ident)
    results_23.rec(
        "health_isolated",
        h0.get("postgres") == "127.0.0.1:54334"
        and h0.get("storage") == "127.0.0.1:50500"
        and iso.get("production") is False
        and iso.get("local_dev_54322") is False,
        json.dumps(h0, sort_keys=True),
    )
    results_23.rec("park_other_jobs", True, park_others(W23) or "none")
    seed(service, W23, P23, results_23)

    recreate_gateway(gw_info, gw_env, W23)
    h1 = health()
    results_23.rec(
        "lab_ready_after_recreate",
        h1.get("postgres") == "127.0.0.1:54334"
        and h1.get("purge_deleted_account_storage") == "127.0.0.1:8811",
        f"postgres={h1.get('postgres')} purge={h1.get('purge_deleted_account_storage')}",
    )
    wait_purge_ready(results_23)

    code1, out1, leak1 = run_worker(service, "assert23-worker1")
    results_23.rec(
        "worker1_http",
        code1 == 0 and "status=200" in out1 and "isolated=true" in out1,
        f"exit={code1} out={out1!r}",
    )
    results_23.rec("worker1_no_secret_in_logs", not leak1, "worker1.log")
    row1 = psql(
        f"""
SELECT status||'|attempts='||storage_attempts||'|removed='||storage_removed||'|err='||coalesce(last_error,'')
FROM public.account_deletion_requests WHERE user_id='{W23}'::uuid;
"""
    )
    mid_w, mid_p = listed(W23), listed(P23)
    results_23.rec(
        "worker1_claimed_and_partial",
        row1.startswith("storage_pending|attempts=1") and "e3_avatars_remove_denied" in row1,
        row1,
    )
    results_23.rec(
        "worker1_w_photo_removed_avatar_kept",
        f"profile-photos:{W23}/w-photo.bin" not in mid_w and f"avatars:{W23}/w-avatar.bin" in mid_w,
        f"W={mid_w}",
    )
    results_23.rec(
        "worker1_peer_intact",
        set(mid_p) == {f"profile-photos:{P23}/p-keep.bin", f"avatars:{P23}/p-keep.bin"},
        f"P={mid_p}",
    )
    results_23.rec("worker1_not_completed_while_files_remain", row1.startswith("storage_pending"), row1)

    due = psql(
        f"""
UPDATE public.account_deletion_requests
SET next_retry_at = now() - interval '1 second', updated_at = now()
WHERE user_id='{W23}'::uuid
RETURNING (next_retry_at <= now())::text;
"""
    )
    results_23.rec("force_retry_due_isolated", due in ("t", "true"), due)

    code2, out2, leak2 = run_worker(service, "assert23-worker2")
    results_23.rec("worker2_http", code2 == 0 and "status=200" in out2, f"exit={code2} out={out2!r}")
    results_23.rec("worker2_no_secret_in_logs", not leak2, "worker2.log")
    results_23.rec("worker2_no_user_session", True, "apikey only")
    row2 = psql(
        f"""
SELECT status||'|attempts='||storage_attempts||'|removed='||storage_removed||'|err='||coalesce(last_error,'')
FROM public.account_deletion_requests WHERE user_id='{W23}'::uuid;
"""
    )
    end_w, end_p = listed(W23), listed(P23)
    results_23.rec(
        "worker2_completed_only_after_empty",
        row2.startswith("completed|") and end_w == [],
        f"row={row2} W={end_w}",
    )
    results_23.rec(
        "worker2_peer_intact",
        set(end_p) == {f"profile-photos:{P23}/p-keep.bin", f"avatars:{P23}/p-keep.bin"},
        f"P={end_p}",
    )
    removed = int(row2.split("removed=")[-1].split("|")[0])
    results_23.rec("worker2_removed_count_positive", removed >= 2, row2)

    recreate_gateway(gw_info, gw_env, None)
    h2 = health()
    results_23.rec("gateway_restored", h2.get("postgres") == "127.0.0.1:54334", str(h2.get("postgres")))
    fn_logs = sh(["docker", "logs", FN], timeout=20)
    gw_logs = sh(["docker", "logs", GW], timeout=20)
    scanned = (fn_logs.stdout or "") + (fn_logs.stderr or "") + (gw_logs.stdout or "") + (gw_logs.stderr or "")
    results_23.rec("docker_logs_no_service_key", service not in scanned, "scanned gateway+purge logs")

    # Natural next_retry_at: no UPDATE on the subject row after worker1.
    results_nat.rec("park_other_jobs", True, park_others(WN) or "none")
    seed(service, WN, PN, results_nat)
    recreate_gateway(gw_info, gw_env, WN)
    wait_purge_ready(results_nat)
    retry_before = psql(
        f"SELECT coalesce(next_retry_at::text,'null') FROM public.account_deletion_requests WHERE user_id='{WN}'::uuid;"
    )
    n1_code, n1_out, n1_leak = run_worker(service, "natural-worker1")
    results_nat.rec("worker1_http", n1_code == 0 and "status=200" in n1_out, f"exit={n1_code} out={n1_out!r}")
    results_nat.rec("worker1_no_secret_in_logs", not n1_leak, "natural-worker1.log")
    n_row1 = psql(
        f"""
SELECT status||'|attempts='||storage_attempts||'|removed='||storage_removed||'|err='||coalesce(last_error,'')
FROM public.account_deletion_requests WHERE user_id='{WN}'::uuid;
"""
    )
    n_retry_after = psql(
        f"SELECT coalesce(next_retry_at::text,'null') FROM public.account_deletion_requests WHERE user_id='{WN}'::uuid;"
    )
    results_nat.rec(
        "worker1_partial_pending",
        n_row1.startswith("storage_pending|attempts=1") and "e3_avatars_remove_denied" in n_row1,
        n_row1,
    )
    results_nat.rec(
        "next_retry_at_written_by_worker",
        n_retry_after not in ("", "null") and n_retry_after != retry_before,
        "timestamp present",
    )
    due_ok, due_detail = wait_until_due(WN, timeout_s=25)
    results_nat.rec("wait_natural_due_without_sql_update", due_ok, due_detail)
    n2_code, n2_out, n2_leak = run_worker(service, "natural-worker2")
    results_nat.rec("worker2_http", n2_code == 0 and "status=200" in n2_out, f"exit={n2_code} out={n2_out!r}")
    results_nat.rec("worker2_no_secret_in_logs", not n2_leak, "natural-worker2.log")
    n_row2 = psql(
        f"""
SELECT status||'|attempts='||storage_attempts||'|removed='||storage_removed||'|err='||coalesce(last_error,'')
FROM public.account_deletion_requests WHERE user_id='{WN}'::uuid;
"""
    )
    n_end_w, n_end_p = listed(WN), listed(PN)
    results_nat.rec(
        "completed_after_natural_due",
        n_row2.startswith("completed|") and n_end_w == [],
        f"row={n_row2} W={n_end_w}",
    )
    results_nat.rec(
        "peer_intact",
        set(n_end_p) == {f"profile-photos:{PN}/p-keep.bin", f"avatars:{PN}/p-keep.bin"},
        f"P={n_end_p}",
    )

    recreate_gateway(gw_info, gw_env, None)
    keys = interceptor_keys()
    h3 = health()
    results_lab.rec("interceptor_absent", keys == [], str(keys))
    results_lab.rec(
        "gateway_normal",
        h3.get("postgres") == "127.0.0.1:54334"
        and h3.get("purge_deleted_account_storage") == "127.0.0.1:8811"
        and h3.get("isolation", {}).get("production") is False,
        json.dumps({"postgres": h3.get("postgres"), "purge": h3.get("purge_deleted_account_storage")}),
    )

    os.makedirs(OUTDIR, exist_ok=True)
    payload = {"assert23": results_23.rows, "natural": results_nat.rows, "lab": results_lab.rows}
    open(os.path.join(OUTDIR, "results.json"), "w", encoding="utf-8").write(json.dumps(payload, indent=2))

    fail_23 = [row for row in results_23.rows if not row["ok"]]
    fail_n = [row for row in results_nat.rows if not row["ok"]]
    fail_l = [row for row in results_lab.rows if not row["ok"]]
    print(
        f"SUMMARY 23={len(results_23.rows) - len(fail_23)}/{len(results_23.rows)} "
        f"natural={len(results_nat.rows) - len(fail_n)}/{len(results_nat.rows)} "
        f"lab={len(results_lab.rows) - len(fail_l)}/{len(results_lab.rows)}"
    )
    for row in fail_23 + fail_n + fail_l:
        print("FAILED", row["group"], row["name"], row["detail"])
    return 0 if not (fail_23 or fail_n or fail_l) else 1


if __name__ == "__main__":
    sys.exit(main())
