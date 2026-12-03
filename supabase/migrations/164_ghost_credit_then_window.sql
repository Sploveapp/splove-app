-- Achat unitaire : 1 crédit ghost_mode par transaction Apple, sans fenêtre.
-- Le premier Discret, sans fenêtre active, débite ce crédit et ouvre les 24 h
-- dans la même transaction. Une fenêtre déjà ouverte ne change que ghost_move_visible.
-- L'ouverture ne dépend pas de la valeur déjà stockée dans ghost_move_visible.

begin;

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

  -- Même transaction que l'insert ci-dessus. Écriture déjà validée en 162.
  insert into public.user_credits as credits (user_id, credit_type, quantity)
  values (p_user_id, 'ghost_mode', 1)
  on conflict (user_id, credit_type)
  do update set quantity = coalesce(credits.quantity, 0) + 1;

  if not found then
    raise exception 'ghost_credit_not_applied';
  end if;

  return 'credited';
end;
$function$;

revoke all on function public.splove_grant_apple_ghost_sandbox(uuid, text)
from public, anon, authenticated;

grant execute on function public.splove_grant_apple_ghost_sandbox(uuid, text)
to service_role;

comment on function public.splove_grant_apple_ghost_sandbox(uuid, text) is
  'Après vérification Apple : 1 crédit ghost_mode dans la même transaction que l''enregistrement. Un rejeu retourne replayed sans crédit, sans fenêtre et sans changer la visibilité.';

create or replace function public.splove_set_ghost_move_visible(p_visible boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid;
  v_visible boolean;
  v_included boolean;
  v_window_active boolean;
  v_ends timestamptz;
  v_exp timestamptz;
begin
  v_uid := auth.uid();
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;

  perform 1
  from public.profiles p
  where p.id = v_uid
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'profile_not_found');
  end if;

  select coalesce(fa.ends_at, fa.expires_at)
  into v_ends
  from public.feature_activations fa
  where fa.user_id = v_uid
    and fa.feature_type = 'ghost_mode'
    and coalesce(fa.ends_at, fa.expires_at) > now()
    and coalesce(fa.status, 'active') = 'active'
  order by coalesce(fa.ends_at, fa.expires_at) desc
  limit 1;

  v_window_active := v_ends is not null;
  v_visible := coalesce(p_visible, true);
  v_included := public.viewer_may_activate_ghost_mode(v_uid);

  -- Fenêtre déjà active : visibilité seule. Le second Discret arrive ici.
  if v_window_active then
    update public.profiles
    set ghost_move_visible = v_visible
    where id = v_uid;

    return jsonb_build_object(
      'ok', true,
      'ghost_move_visible', v_visible,
      'window_active', true,
      'ends_at', v_ends,
      'credit_consumed', false
    );
  end if;

  -- Demande Discret, aucune fenêtre active, crédit disponible.
  -- L'ancienne valeur de ghost_move_visible n'entre pas dans la décision.
  if v_visible is false then
    update public.user_credits
    set quantity = quantity - 1
    where user_id = v_uid
      and credit_type = 'ghost_mode'
      and quantity >= 1;

    if found then
      v_exp := now() + interval '24 hours';

      insert into public.feature_activations (
        user_id,
        feature_type,
        starts_at,
        ends_at,
        status
      )
      values (
        v_uid,
        'ghost_mode',
        now(),
        v_exp,
        'active'
      );

      update public.profiles
      set ghost_move_visible = false
      where id = v_uid;

      return jsonb_build_object(
        'ok', true,
        'ghost_move_visible', false,
        'window_active', true,
        'ends_at', v_exp,
        'credit_consumed', true
      );
    end if;
  end if;

  if v_included or exists (
    select 1
    from public.user_credits as credits
    where credits.user_id = v_uid
      and credits.credit_type = 'ghost_mode'
      and credits.quantity >= 1
  ) then
    update public.profiles
    set ghost_move_visible = v_visible
    where id = v_uid;

    return jsonb_build_object(
      'ok', true,
      'ghost_move_visible', v_visible,
      'window_active', false,
      'ends_at', null,
      'credit_consumed', false
    );
  end if;

  return jsonb_build_object(
    'ok', false,
    'error', 'ghost_not_entitled',
    'window_active', false
  );
end;
$$;

comment on function public.splove_set_ghost_move_visible(boolean) is
  'Discret sans fenêtre active et avec un crédit : débite 1 ghost_mode si quantity >= 1 et ouvre 24 h dans la même transaction, même si ghost_move_visible est déjà false. Fenêtre active : seulement ghost_move_visible, heure de fin inchangée. Sans crédit, SPLove+ ou un entitlement bascule sans débit.';

revoke all on function public.splove_set_ghost_move_visible(boolean) from public;
grant execute on function public.splove_set_ghost_move_visible(boolean) to authenticated;
grant execute on function public.splove_set_ghost_move_visible(boolean) to service_role;

commit;
