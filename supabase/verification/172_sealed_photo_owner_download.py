#!/usr/bin/env python3
"""Tests réels de téléchargement 172. À exécuter seulement APRÈS application explicite de 172.

Local uniquement. Données isolées m172.*. Ne touche pas aux photos de Sam.
N'appelle pas Sightengine. N'applique pas la migration.
"""
from __future__ import annotations

import hashlib
import json
import subprocess
import sys
import urllib.error
import urllib.request

API = "http://127.0.0.1:54321"
DB = "supabase_db_SPLOVE-APP"
SAM = "1fad553c-10d5-4c52-9dcb-53fa10bb88a4"

OWNER = "a1720001-0000-4000-8000-000000000001"
PEER = "a1720001-0000-4000-8000-000000000002"
STRANGER = "a1720001-0000-4000-8000-000000000003"
ALL_IDS = [OWNER, PEER, STRANGER]
EMAILS = {
    OWNER: "m172.owner@test.local",
    PEER: "m172.peer@test.local",
    STRANGER: "m172.stranger@test.local",
}
PASSWORD = "M172LocalOnly!" + hashlib.sha256(b"m172-local-fixture").hexdigest()[:12]
JPEG = (
    b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"
    b"\xff\xdb\x00C\x00" + bytes([8] * 64)
    + b"\xff\xc0\x00\x0b\x08\x00\x01\x00\x01\x01\x01\x11\x00"
    + b"\xff\xc4\x00\x14\x00\x01\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x08"
    + b"\xff\xda\x00\x08\x01\x01\x00\x00?\x00\x7f\xff\xd9"
)
SHA = hashlib.sha256(JPEG).hexdigest()
RESULT_APPROVED = "a1720002-0000-4000-8000-000000000001"
RESULT_PENDING = "a1720002-0000-4000-8000-000000000002"

KEYS: dict[str, str] = {}
RESULTS: list[tuple[str, str, str]] = []


def log(msg: str) -> None:
    print(msg, flush=True)


def record(name: str, status: str, detail: str = "") -> None:
    RESULTS.append((name, status, detail))
    log(f"[{status}] {name}" + (f" — {detail}" if detail else ""))


def fail(name: str, detail: str) -> None:
    record(name, "FAIL", detail)
    raise SystemExit(1)


def psql(sql: str, tuples_only: bool = True) -> str:
    args = ["docker", "exec", "-i", DB, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"]
    if tuples_only:
        args.append("-At")
    proc = subprocess.run(args, input=sql, text=True, capture_output=True)
    if proc.returncode != 0:
        raise RuntimeError((proc.stderr or proc.stdout or "").strip())
    lines = [ln for ln in proc.stdout.splitlines() if ln.strip()]
    return lines[-1] if lines else ""


def load_keys() -> None:
    proc = subprocess.run(
        ["/opt/homebrew/bin/supabase", "status", "-o", "env"],
        cwd="/Users/elliotlinda/Desktop/SPLOVE-APP",
        text=True,
        capture_output=True,
    )
    if proc.returncode != 0:
        fail("local_keys", "supabase status failed")
    env = {}
    for line in proc.stdout.splitlines():
        if "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip('"')
    anon = env.get("ANON_KEY") or env.get("SUPABASE_ANON_KEY")
    service = env.get("SERVICE_ROLE_KEY") or env.get("SUPABASE_SERVICE_ROLE_KEY")
    url = (env.get("API_URL") or env.get("SUPABASE_URL") or API).rstrip("/")
    if not anon or not service:
        fail("local_keys", "missing local keys")
    if "127.0.0.1" not in url and "localhost" not in url:
        fail("local_keys", "refusing non-local API URL")
    KEYS["anon"] = anon
    KEYS["service"] = service
    KEYS["url"] = url


def http(method: str, path: str, *, token: str | None = None, apikey: str | None = None,
         data: bytes | None = None, content_type: str | None = None, extra: dict[str, str] | None = None,
         allow_no_auth: bool = False) -> tuple[int, bytes]:
    headers = {}
    if not allow_no_auth:
        headers["apikey"] = apikey or KEYS["anon"]
    elif apikey:
        headers["apikey"] = apikey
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


def login(email: str) -> str:
    status, body = http(
        "POST",
        "/auth/v1/token?grant_type=password",
        data=json.dumps({"email": email, "password": PASSWORD}).encode(),
        content_type="application/json",
    )
    if status != 200:
        fail("login_" + email, f"status={status}")
    token = json.loads(body.decode()).get("access_token")
    if not token:
        fail("login_" + email, "no access_token")
    return token


def sealed_path(slot: int, result_id: str) -> str:
    return f"{OWNER}/seal_s{slot}_{result_id.replace('-', '')}_{SHA[:16]}"


def public_url(path: str) -> str:
    encoded = "/".join(urllib.request.quote(p, safe="") for p in path.split("/"))
    return f"{KEYS['url']}/storage/v1/object/public/profile-photos/{encoded}"


def sam_snapshot() -> str:
    return psql(
        f"""
        SELECT photo1_status || '|' || photo2_status || '|' ||
               COALESCE(portrait_url,'') || '|' || COALESCE(fullbody_url,'')
        FROM public.profiles WHERE id = '{SAM}';
        """
    )


def cleanup() -> None:
    ids = ",".join(f"'{i}'" for i in ALL_IDS)
    emails = ",".join(f"'{e}'" for e in EMAILS.values())
    if KEYS.get("service"):
        for uid in ALL_IDS:
            status, body = http(
                "POST",
                "/storage/v1/object/list/profile-photos",
                token=KEYS["service"],
                apikey=KEYS["service"],
                data=json.dumps({"prefix": uid, "limit": 100}).encode(),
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
                        to_delete.append(n if str(n).startswith(uid + "/") else f"{uid}/{n}")
                if to_delete:
                    http(
                        "DELETE",
                        "/storage/v1/object/profile-photos",
                        token=KEYS["service"],
                        apikey=KEYS["service"],
                        data=json.dumps({"prefixes": to_delete}).encode(),
                        content_type="application/json",
                    )
    psql(
        f"""
        DELETE FROM public.photo_moderation_results WHERE user_id IN ({ids});
        DELETE FROM auth.identities WHERE user_id IN ({ids});
        DELETE FROM auth.users WHERE id IN ({ids}) OR lower(email) IN ({emails});
        SELECT 1;
        """
    )


def setup() -> None:
    cleanup()
    instance = psql("SELECT COALESCE((SELECT id::text FROM auth.instances LIMIT 1), '00000000-0000-0000-0000-000000000000');")
    values = []
    identities = []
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
        CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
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
           SET onboarding_done = CASE WHEN id = '{STRANGER}' THEN false ELSE true END,
               first_name = 'M172',
               birth_date = '1990-01-15'
         WHERE id IN ({",".join(f"'{i}'" for i in ALL_IDS)});
        SELECT 1;
        """
    )
    record("setup_isolated_users", "PASS", "3 comptes m172.*")


def upload_sealed(path: str) -> None:
    status, body = http(
        "POST",
        f"/storage/v1/object/profile-photos/{path}",
        token=KEYS["service"],
        apikey=KEYS["service"],
        data=JPEG,
        content_type="image/jpeg",
        extra={"x-upsert": "true"},
    )
    if status not in (200, 201):
        fail("service_role_upload", f"status={status} body={body[:160]!r}")


def assert_owner_assigned(path: str) -> None:
    row = psql(
        f"""
        SELECT 'MARK:' || COALESCE(owner::text,'NULL') || '|' || COALESCE(owner_id,'NULL')
        FROM storage.objects
        WHERE bucket_id = 'profile-photos' AND name = '{path}';
        """
    )
    expected = f"MARK:{OWNER}|{OWNER}"
    if row != expected:
        fail("owner_assigned", f"path={path} row={row}")
    record("owner_assigned_" + path.split("/")[-1][:12], "PASS", "owner et owner_id = titulaire")


def download(path: str, token: str | None, anon: bool = False) -> tuple[int, bytes]:
    if anon:
        return http(
            "GET",
            f"/storage/v1/object/profile-photos/{path}",
            allow_no_auth=True,
        )
    return http(
        "GET",
        f"/storage/v1/object/authenticated/profile-photos/{path}",
        token=token,
    )


def main() -> None:
    sam_before = None
    try:
        load_keys()
        applied = psql("SELECT EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = '172');")
        if applied != "t":
            fail("migration_172_applied", "172 absente — ne pas exécuter ces téléchargements avant application")
        sam_before = sam_snapshot()
        setup()

        approved = sealed_path(1, RESULT_APPROVED)
        pending = sealed_path(2, RESULT_PENDING)
        psql(
            f"""
            INSERT INTO public.photo_moderation_results (
              id, user_id, photo_slot, storage_path, status, provider, provider_labels
            ) VALUES
              ('{RESULT_APPROVED}', '{OWNER}', 1, '{OWNER}/portrait_m172.jpg', 'approved', 'sightengine',
               jsonb_build_object('content_sha256', '{SHA}')),
              ('{RESULT_PENDING}', '{OWNER}', 2, '{OWNER}/body_m172.jpg', 'pending_review', 'sightengine',
               jsonb_build_object('content_sha256', '{SHA}'));
            SELECT 1;
            """
        )
        upload_sealed(approved)
        upload_sealed(pending)
        assert_owner_assigned(approved)
        assert_owner_assigned(pending)

        psql(
            f"""
            UPDATE public.profiles
               SET photo1_status = 'approved',
                   portrait_url = '{public_url(approved)}',
                   main_photo_url = '{public_url(approved)}',
                   avatar_url = '{public_url(approved)}',
                   portrait_path = '{public_url(approved)}',
                   photo2_status = 'pending_review',
                   onboarding_done = false,
                   onboarding_completed = false,
                   profile_completed = false
             WHERE id = '{OWNER}';
            SELECT 1;
            """
        )
        owner_jwt = login(EMAILS[OWNER])
        stranger_jwt = login(EMAILS[STRANGER])
        status, body = download(approved, stranger_jwt)
        if status == 200:
            fail("download_unauthorized_approved", "utilisateur non autorisé a lu une photo approuvée")
        record("download_unauthorized_approved", "PASS", f"HTTP {status}")

        psql(
            f"""
            UPDATE public.profiles
               SET onboarding_done = true
             WHERE id = '{OWNER}';
            SELECT 1;
            """
        )

        peer_jwt = login(EMAILS[PEER])

        status, body = download(approved, owner_jwt)
        if status != 200 or body != JPEG:
            fail("download_owner", f"status={status} len={len(body)}")
        record("download_owner", "PASS", "titulaire télécharge le sceau approuvé")

        status, body = download(approved, peer_jwt)
        if status != 200 or body != JPEG:
            fail("download_authorized_peer", f"status={status} len={len(body)}")
        record("download_authorized_peer", "PASS", "pair autorisé télécharge le sceau approuvé")

        status, body = download(pending, peer_jwt)
        if status == 200:
            fail("download_unauthorized_pending", "pair a lu un sceau non approuvé")
        record("download_unauthorized_pending", "PASS", f"status={status}")

        status, body = download(pending, stranger_jwt)
        if status == 200:
            fail("download_unauthorized_stranger", "utilisateur non autorisé a lu un sceau non publié")
        record("download_unauthorized_stranger", "PASS", f"status={status}")

        status, body = download(approved, None, anon=True)
        if status == 200:
            fail("download_anonymous", "anonyme a lu le sceau")
        record("download_anonymous", "PASS", f"status={status}")

        status, body = http(
            "GET",
            f"/storage/v1/object/authenticated/profile-photos/{approved}",
            token=None,
            apikey=KEYS["anon"],
        )
        if status == 200:
            fail("download_anonymous_authenticated_route", "route authenticated sans JWT a lu le sceau")
        record("download_anonymous_authenticated_route", "PASS", f"status={status}")

        status, body = download(pending, owner_jwt)
        if status != 200 or body != JPEG:
            fail("download_owner_pending", f"status={status}")
        record("download_owner_pending", "PASS", "titulaire lit son sceau non publié")

        status, _ = http("DELETE", f"/storage/v1/object/profile-photos/{approved}", token=owner_jwt)
        status2, body2 = download(approved, owner_jwt)
        if status2 != 200 or body2 != JPEG:
            fail("seal_delete_still_blocked", f"delete_status={status} after={status2}")
        record("seal_delete_still_blocked", "PASS", f"delete_status={status}")

        status, _ = http(
            "POST",
            f"/storage/v1/object/profile-photos/{OWNER}/seal_s1_ffffffffffffffffffffffffffffffff_0123456789abcdef",
            token=owner_jwt,
            data=JPEG,
            content_type="image/jpeg",
        )
        if status in (200, 201):
            fail("seal_insert_still_blocked", f"status={status}")
        record("seal_insert_still_blocked", "PASS", f"status={status}")

        null_owner_path = f"{OWNER}/plain_null_owner_m172.jpg"
        status, body = http(
            "POST",
            f"/storage/v1/object/profile-photos/{null_owner_path}",
            token=KEYS["service"],
            apikey=KEYS["service"],
            data=JPEG,
            content_type="image/jpeg",
            extra={"x-upsert": "true"},
        )
        if status not in (200, 201):
            fail("null_owner_fixture_upload", f"status={status}")
        owner_row = psql(
            f"""
            SELECT 'MARK:' || COALESCE(owner::text,'NULL')
            FROM storage.objects
            WHERE bucket_id = 'profile-photos' AND name = '{null_owner_path}';
            """
        )
        if owner_row != "MARK:NULL":
            fail("null_owner_fixture_upload", f"owner unexpectedly assigned: {owner_row}")
        status, _ = download(null_owner_path, owner_jwt)
        if status == 200:
            fail("null_owner_not_globally_readable", "objet owner NULL lisible")
        record("null_owner_not_globally_readable", "PASS", f"status={status}")

        public_flag = psql("SELECT public::text FROM storage.buckets WHERE id = 'profile-photos';")
        if public_flag != "false":
            fail("bucket_still_private", public_flag)
        record("bucket_still_private", "PASS", "profile-photos privé")
    except SystemExit:
        raise
    except Exception as e:
        fail("unexpected", str(e)[:400])
    finally:
        cleanup()
        leftover = psql(
            f"SELECT count(*) FROM auth.users WHERE id IN ({','.join(repr(i) for i in ALL_IDS)});"
        )
        if leftover != "0":
            record("cleanup_isolated", "FAIL", f"users={leftover}")
        else:
            record("cleanup_isolated", "PASS", "fixtures m172 supprimées")
        if sam_before is not None:
            sam_after = sam_snapshot()
            if sam_after != sam_before:
                record("sam_unchanged", "FAIL", "Sam a changé")
            else:
                record("sam_unchanged", "PASS", "photos Sam inchangées")
        log("---SUMMARY---")
        for name, status, detail in RESULTS:
            log(f"{status}\t{name}\t{detail}")
        if any(status != "PASS" for _, status, _ in RESULTS):
            sys.exit(1)


if __name__ == "__main__":
    main()
