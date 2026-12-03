begin;

-- Mode discret à l'unité (splove_ghost_24h), sandbox Apple.
-- N'active rien depuis le client : seul service_role, après vérification du JWS.
-- Une transaction déjà vue ne crée pas une seconde fenêtre.

create table if not exists public.splove_apple_ghost_sandbox_transactions (
  transaction_id text primary key,
  user_id uuid not null,
  created_at timestamptz not null default now()
);

alter table public.splove_apple_ghost_sandbox_transactions
  enable row level security;

revoke all on table public.splove_apple_ghost_sandbox_transactions
from public, anon, authenticated;

create or replace function public.splove_grant_apple_ghost_sandbox(
  p_user_id uuid,
  p_transaction_id text
)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_transaction_id text := nullif(btrim(p_transaction_id), '');
  v_exp timestamptz;
begin
  if p_user_id is null or v_transaction_id is null then
    raise exception 'missing_apple_purchase_fields';
  end if;

  perform 1
  from public.profiles
  where id = p_user_id
  for update;

  if not found then
    raise exception 'ghost_profile_missing';
  end if;

  insert into public.splove_apple_ghost_sandbox_transactions (transaction_id, user_id)
  values (v_transaction_id, p_user_id)
  on conflict (transaction_id) do nothing;

  if not found then
    return 'replayed';
  end if;

  if exists (
    select 1
    from public.feature_activations fa
    where fa.user_id = p_user_id
      and fa.feature_type = 'ghost_mode'
      and coalesce(fa.ends_at, fa.expires_at) > now()
      and coalesce(fa.status, 'active') = 'active'
  ) then
    -- Même transaction que l'insert ci-dessus : un seul crédit, ou rien si échec.
    insert into public.user_credits as credits (user_id, credit_type, quantity)
    values (p_user_id, 'ghost_mode', 1)
    on conflict (user_id, credit_type)
    do update set quantity = coalesce(credits.quantity, 0) + 1;

    return 'credited';
  end if;

  v_exp := now() + interval '24 hours';

  insert into public.feature_activations (
    user_id,
    feature_type,
    starts_at,
    ends_at,
    status
  )
  values (
    p_user_id,
    'ghost_mode',
    now(),
    v_exp,
    'active'
  );

  update public.profiles
  set ghost_move_visible = false
  where id = p_user_id;

  return 'activated';
end;
$function$;

revoke all on function public.splove_grant_apple_ghost_sandbox(uuid, text)
from public, anon, authenticated;

grant execute on function public.splove_grant_apple_ghost_sandbox(uuid, text)
to service_role;

comment on function public.splove_grant_apple_ghost_sandbox(uuid, text) is
  'Active le Mode discret 24 h une seule fois par transaction Apple sandbox. Si le mode est déjà actif, attribue un crédit ghost_mode dans la même transaction. Un rejeu retourne replayed sans second effet.';

-- Précontrôle : la fonction d'attribution existe, et le mode est-il déjà actif.
create or replace function public.splove_apple_ghost_sandbox_preflight(
  p_user_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_user_id is null then
    return jsonb_build_object('ok', false, 'grant_ready', false, 'error', 'missing_user');
  end if;

  if pg_catalog.to_regprocedure('public.splove_grant_apple_ghost_sandbox(uuid,text)') is null then
    return jsonb_build_object('ok', false, 'grant_ready', false, 'error', 'grant_function_missing');
  end if;

  return jsonb_build_object(
    'ok', true,
    'grant_ready', true,
    'already_active', exists (
      select 1
      from public.feature_activations fa
      where fa.user_id = p_user_id
        and fa.feature_type = 'ghost_mode'
        and coalesce(fa.ends_at, fa.expires_at) > pg_catalog.now()
        and coalesce(fa.status, 'active') = 'active'
    )
  );
end;
$function$;

revoke all on function public.splove_apple_ghost_sandbox_preflight(uuid)
from public, anon, authenticated;

grant execute on function public.splove_apple_ghost_sandbox_preflight(uuid)
to service_role;

comment on function public.splove_apple_ghost_sandbox_preflight(uuid) is
  'Indique si splove_grant_apple_ghost_sandbox est disponible et si le Mode discret est déjà actif. N''achète rien.';

commit;
