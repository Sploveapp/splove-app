#!/usr/bin/env python3
"""Local atomic reject+reason tests. Isolated accounts only. Does not touch Sam."""
from __future__ import annotations

import hashlib
import json
import subprocess
import sys
import time
import urllib.error
import urllib.request

API = "http://127.0.0.1:54321"
DB = "supabase_db_SPLOVE-APP"
SAM = "1fad553c-10d5-4c52-9dcb-53fa10bb88a4"
OWNER = "a1780001-0000-4000-8000-000000000001"
STAFF = "a1780001-0000-4000-8000-000000000002"
ALL = [OWNER, STAFF]
EMAILS = {OWNER: "m178.owner@test.local", STAFF: "m178.staff@test.local"}
PASSWORD = "M178LocalOnly!" + hashlib.sha256(b"m178-atomic-reject").hexdigest()[:12]
JPEG = (
    b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"
    b"\xff\xdb\x00C\x00" + bytes([8] * 64)
    + b"\xff\xc0\x00\x0b\x08\x00\x01\x00\x01\x01\x01\x11\x00"
    + b"\xff\xc4\x00\x14\x00\x01\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x08"
    + b"\xff\xda\x00\x08\x01\x01\x00\x00?\x00\x7f\xff\xd9"
)
SHA = hashlib.sha256(JPEG).hexdigest()
R_REJECT = "a1780002-0000-4000-8000-000000000001"
PATH = f"{OWNER}/portrait_m178.jpg"
REASON = "Photo non conforme aux consignes"
KEYS: dict[str, str] = {}
RESULTS: list[tuple[str, str, str]] = []
SAM_PENDING_BEFORE = ""


def log(msg: str) -> None:
    print(msg, flush=True)


def record(name: str, status: str, detail: str = "") -> None:
    RESULTS.append((name, status, detail))
    log(f"[{status}] {name}" + (f" — {detail}" if detail else ""))


def fail(name: str, detail: str) -> None:
    record(name, "FAIL", detail)
    raise SystemExit(1)


def psql(sql: str) -> str:
    proc = subprocess.run(
        ["docker", "exec", "-i", DB, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At"],
        input=sql, text=True, capture_output=True,
    )
    if proc.returncode != 0:
        raise RuntimeError((proc.stderr or proc.stdout or "").strip())
    lines = [
        ln for ln in proc.stdout.splitlines()
        if ln.strip()
        and not ln.startswith("WARNING")
        and "collation" not in ln.lower()
        and not ln.startswith("DETAIL")
        and not ln.startswith("HINT")
        and "Rebuild" not in ln
    ]
    return lines[-1] if lines else ""


def load_keys() -> None:
    proc = subprocess.run(
        ["/opt/homebrew/bin/supabase", "status", "-o", "env"],
        cwd="/Users/elliotlinda/Desktop/SPLOVE-APP", text=True, capture_output=True,
    )
    env = {}
    for line in proc.stdout.splitlines():
        if "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip('"')
    KEYS["anon"] = env.get("ANON_KEY") or env.get("SUPABASE_ANON_KEY") or ""
    KEYS["service"] = env.get("SERVICE_ROLE_KEY") or env.get("SUPABASE_SERVICE_ROLE_KEY") or ""
    KEYS["url"] = (env.get("API_URL") or API).rstrip("/")
    if not KEYS["anon"] or not KEYS["service"]:
        fail("local_keys", "clés locales absentes")
    if "127.0.0.1" not in KEYS["url"] and "localhost" not in KEYS["url"]:
        fail("local_keys", "URL non locale")


def http(method, path, *, token=None, apikey=None, data=None, content_type=None, extra=None):
    headers = {"apikey": apikey or KEYS["anon"]}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if content_type:
        headers["Content-Type"] = content_type
    if extra:
        headers.update(extra)
    req = urllib.request.Request(KEYS["url"] + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def invoke(token: str, payload: dict) -> tuple[int, dict | str]:
    status, body = http(
        "POST", "/functions/v1/review-profile-photo",
        token=token, data=json.dumps(payload).encode(), content_type="application/json",
    )
    try:
        parsed = json.loads(body.decode() or "null")
    except json.JSONDecodeError:
        parsed = body.decode(errors="replace")
    return status, parsed


def rpc(payload: dict) -> tuple[int, str]:
    status, body = http(
        "POST", "/rest/v1/rpc/review_profile_photo_commit",
        token=KEYS["service"], apikey=KEYS["service"],
        data=json.dumps(payload).encode(), content_type="application/json",
    )
    return status, body.decode(errors="replace")


def login(email: str) -> str:
    status, body = http(
        "POST", "/auth/v1/token?grant_type=password",
        data=json.dumps({"email": email, "password": PASSWORD}).encode(),
        content_type="application/json",
    )
    if status != 200:
        fail("login_" + email, f"HTTP {status}")
    return json.loads(body.decode())["access_token"]


def snapshot_result() -> str:
    return psql(
        f"""
        SELECT status||'|'||COALESCE(decision_reason,'')||'|'||COALESCE(reviewed_by::text,'')||'|'||
               COALESCE(reviewed_at IS NOT NULL,false)::text
        FROM public.photo_moderation_results WHERE id='{R_REJECT}';
        """
    )


def snapshot_profile() -> str:
    return psql(
        f"SELECT photo1_status||'|'||COALESCE(moderation_strikes_count,0)::text FROM public.profiles WHERE id='{OWNER}';"
    )


def drop_fail_trigger() -> None:
    psql(
        """
        DROP TRIGGER IF EXISTS tmp_178_fail_reject_reason ON public.photo_moderation_results;
        DROP FUNCTION IF EXISTS public.tmp_178_fail_reject_reason();
        SELECT 1;
        """
    )


def cleanup() -> None:
    drop_fail_trigger()
    ids = ",".join(f"'{i}'" for i in ALL)
    emails = ",".join(f"'{e}'" for e in EMAILS.values())
    if KEYS.get("service"):
        status, body = http(
            "POST", "/storage/v1/object/list/profile-photos",
            token=KEYS["service"], apikey=KEYS["service"],
            data=json.dumps({"prefix": OWNER, "limit": 100}).encode(),
            content_type="application/json",
        )
        if status == 200:
            try:
                items = json.loads(body.decode() or "[]")
            except json.JSONDecodeError:
                items = []
            to_delete = []
            for it in items:
                n = it.get("name")
                if n:
                    to_delete.append(n if str(n).startswith(OWNER + "/") else f"{OWNER}/{n}")
            if to_delete:
                http(
                    "DELETE", "/storage/v1/object/profile-photos",
                    token=KEYS["service"], apikey=KEYS["service"],
                    data=json.dumps({"prefixes": to_delete}).encode(),
                    content_type="application/json",
                )
    try:
        psql(
            f"""
            DELETE FROM public.photo_moderation_results WHERE user_id IN ({ids});
            DELETE FROM public.moderation_staff WHERE user_id IN ({ids});
            DELETE FROM auth.identities WHERE user_id IN ({ids});
            DELETE FROM auth.users WHERE id IN ({ids}) OR lower(email) IN ({emails});
            SELECT 1;
            """
        )
    except Exception as e:
        log(f"[WARN] cleanup {e}")


def setup() -> None:
    cleanup()
    instance = psql("SELECT COALESCE((SELECT id::text FROM auth.instances LIMIT 1), '00000000-0000-0000-0000-000000000000');")
    values, identities = [], []
    for uid, email in EMAILS.items():
        values.append(
            f"""('{instance}', '{uid}', 'authenticated', 'authenticated', '{email}',
              extensions.crypt('{PASSWORD}', extensions.gen_salt('bf')), now(),
              '{{"provider":"email","providers":["email"]}}'::jsonb, '{{}}'::jsonb, now(), now(),
              '', '', '', '', '', '', '', '')"""
        )
        identities.append(
            f"""(gen_random_uuid(), '{uid}', '{uid}',
              jsonb_build_object('sub', '{uid}', 'email', '{email}'),
              'email', now(), now(), now())"""
        )
    psql(
        f"""
        INSERT INTO auth.users (
          instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
          confirmation_token, recovery_token, email_change_token_new, email_change,
          email_change_token_current, phone_change, phone_change_token, reauthentication_token
        ) VALUES {", ".join(values)};
        INSERT INTO auth.identities (
          id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
        ) VALUES {", ".join(identities)};
        UPDATE public.profiles
           SET onboarding_done = true, first_name = 'M178', birth_date = '1990-01-15',
               photo1_status = 'pending_review', photo2_status = 'approved',
               moderation_strikes_count = 0
         WHERE id = '{OWNER}';
        UPDATE public.profiles
           SET onboarding_done = true, first_name = 'M178', birth_date = '1990-01-15'
         WHERE id = '{STAFF}';
        INSERT INTO public.moderation_staff(user_id) VALUES ('{STAFF}');
        SELECT 1;
        """
    )
    status, body = http(
        "POST", f"/storage/v1/object/profile-photos/{PATH}",
        token=KEYS["service"], apikey=KEYS["service"],
        data=JPEG, content_type="image/jpeg", extra={"x-upsert": "true"},
    )
    if status not in (200, 201):
        fail("setup_upload", f"HTTP {status}")
    psql(
        f"""
        INSERT INTO public.photo_moderation_results (
          id, user_id, photo_slot, storage_path, status, provider, provider_labels, decision_reason
        ) VALUES (
          '{R_REJECT}', '{OWNER}', 1, '{PATH}', 'pending_review', 'sightengine',
          jsonb_build_object('content_sha256', '{SHA}'), 'age_uncertain'
        );
        SELECT 1;
        """
    )
    record("setup", "PASS", "comptes m178.*")


def rpc_payload(**extra):
    payload = {
        "p_result_id": R_REJECT,
        "p_decision": "rejected",
        "p_reviewed_by": STAFF,
        "p_checked_storage_path": PATH,
        "p_publish_storage_path": None,
        "p_publish_url": None,
        "p_content_sha256": SHA,
        "p_expected_status": "pending_review",
        "p_expected_url": None,
        "p_reject_reason": REASON,
    }
    payload.update(extra)
    return payload


def main() -> None:
    global SAM_PENDING_BEFORE
    sam_before = None
    try:
        load_keys()
        sam_before = psql(f"SELECT photo1_status||'|'||photo2_status FROM public.profiles WHERE id='{SAM}';")
        SAM_PENDING_BEFORE = psql(
            f"""
            SELECT COALESCE(string_agg(id::text||':'||status||':'||COALESCE(decision_reason,''), ',' ORDER BY id), '')
            FROM public.photo_moderation_results
            WHERE user_id='{SAM}' AND status='pending_review';
            """
        )
        setup()
        staff_jwt = login(EMAILS[STAFF])

        status, body = invoke(staff_jwt, {"result_id": R_REJECT, "decision": "rejected"})
        if status != 400 or not isinstance(body, dict) or body.get("error") != "reject_reason_required":
            fail("edge_reason_required", f"HTTP {status} {body}")
        if snapshot_result() != "pending_review|age_uncertain||false":
            fail("edge_reason_required", snapshot_result())
        record("edge_reason_required", "PASS", "HTTP 400, soumission inchangée")

        st, raw = rpc(rpc_payload(p_reject_reason=None))
        if st < 400 or "reject_reason_required" not in raw:
            fail("rpc_reason_required", f"HTTP {st} {raw[:200]}")
        if snapshot_result() != "pending_review|age_uncertain||false":
            fail("rpc_reason_required", snapshot_result())
        record("rpc_reason_required", "PASS", "RPC refuse sans motif")

        st, raw = rpc(rpc_payload(p_expected_status="approved"))
        if st < 400 or "concurrent_profile_change" not in raw:
            fail("rpc_rollback_conflict", f"HTTP {st} {raw[:200]}")
        if snapshot_result() != "pending_review|age_uncertain||false":
            fail("rpc_rollback_conflict", snapshot_result())
        if snapshot_profile() != "pending_review|0":
            fail("rpc_rollback_conflict", snapshot_profile())
        record("rpc_rollback_conflict", "PASS", "échec avant écriture, aucun refus")

        psql(
            f"""
            CREATE OR REPLACE FUNCTION public.tmp_178_fail_reject_reason()
            RETURNS trigger
            LANGUAGE plpgsql
            AS $$
            BEGIN
              IF NEW.id = '{R_REJECT}'::uuid AND NEW.decision_reason = '{REASON}' THEN
                RAISE EXCEPTION 'forced_reject_reason_failure';
              END IF;
              RETURN NEW;
            END;
            $$;
            DROP TRIGGER IF EXISTS tmp_178_fail_reject_reason ON public.photo_moderation_results;
            CREATE TRIGGER tmp_178_fail_reject_reason
              BEFORE UPDATE ON public.photo_moderation_results
              FOR EACH ROW
              EXECUTE FUNCTION public.tmp_178_fail_reject_reason();
            SELECT 1;
            """
        )
        st, raw = rpc(rpc_payload())
        drop_fail_trigger()
        if st < 400 or "forced_reject_reason_failure" not in raw:
            fail("rpc_rollback_forced", f"HTTP {st} {raw[:240]}")
        if snapshot_result() != "pending_review|age_uncertain||false":
            fail("rpc_rollback_forced", snapshot_result())
        if snapshot_profile() != "pending_review|0":
            fail("rpc_rollback_forced", snapshot_profile())
        record("rpc_rollback_forced", "PASS", "échec du motif annule aussi le refus et le profil")

        status, body = invoke(
            staff_jwt,
            {"result_id": R_REJECT, "decision": "rejected", "reject_reason": REASON},
        )
        if status != 200 or not isinstance(body, dict) or body.get("status") != "rejected":
            fail("edge_reject_atomic", f"HTTP {status} {body}")
        row = snapshot_result()
        if row != f"rejected|{REASON}|{STAFF}|true":
            fail("edge_reject_atomic", row)
        labels = psql(
            f"SELECT provider_labels->'human_review_commit'->>'reject_reason' FROM public.photo_moderation_results WHERE id='{R_REJECT}';"
        )
        if labels != REASON:
            fail("edge_reject_atomic", f"trace={labels}")
        if body.get("reviewed_by") != STAFF:
            fail("edge_reject_atomic", f"reviewed_by={body.get('reviewed_by')}")
        record("edge_reject_atomic", "PASS", "refus, motif et reviewed_by enregistrés ensemble")
    except SystemExit:
        raise
    except Exception as e:
        fail("unexpected", str(e)[:400])
    finally:
        cleanup()
        leftover = psql(f"SELECT count(*) FROM auth.users WHERE id IN ({','.join(repr(i) for i in ALL)});")
        record("cleanup", "PASS" if leftover == "0" else "FAIL", f"users={leftover}")
        if sam_before is not None:
            sam_after = psql(f"SELECT photo1_status||'|'||photo2_status FROM public.profiles WHERE id='{SAM}';")
            pending_after = psql(
                f"""
                SELECT COALESCE(string_agg(id::text||':'||status||':'||COALESCE(decision_reason,''), ',' ORDER BY id), '')
                FROM public.photo_moderation_results
                WHERE user_id='{SAM}' AND status='pending_review';
                """
            )
            record("sam_unchanged", "PASS" if sam_after == sam_before else "FAIL", sam_after)
            record(
                "sam_pending_unchanged",
                "PASS" if pending_after == SAM_PENDING_BEFORE else "FAIL",
                f"pending={pending_after.count(',')+1 if pending_after else 0}",
            )
        log("---SUMMARY---")
        for name, status, detail in RESULTS:
            log(f"{status}\t{name}\t{detail}")
        if any(s != "PASS" for _, s, _ in RESULTS):
            sys.exit(1)


if __name__ == "__main__":
    time.sleep(3)
    main()
