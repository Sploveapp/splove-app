-- Rappel unique 30 minutes avant la fin d'une fenêtre Mode discret.
-- Au moment de l'envoi : fenêtre encore active et profil en Discret.
-- Un crédit sans fenêtre ne rappelle rien. Aucun cron n'est créé ici.

begin;

create table if not exists public.ghost_mode_expiry_reminders (
  user_id uuid not null,
  ends_at timestamptz not null,
  dispatched boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (user_id, ends_at)
);

alter table public.ghost_mode_expiry_reminders enable row level security;

revoke all on table public.ghost_mode_expiry_reminders
from public, anon, authenticated;

create or replace function public.splove_dispatch_due_ghost_expiry_reminders(
  p_now timestamptz default now()
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_row record;
  v_visible boolean;
  v_still_active boolean;
  v_sent integer := 0;
begin
  for v_row in
    select
      fa.user_id,
      coalesce(fa.ends_at, fa.expires_at) as ends_at
    from public.feature_activations fa
    where fa.feature_type = 'ghost_mode'
      and coalesce(fa.status, 'active') = 'active'
      and coalesce(fa.ends_at, fa.expires_at) > v_now
      and coalesce(fa.ends_at, fa.expires_at) <= v_now + interval '30 minutes'
      and not exists (
        select 1
        from public.ghost_mode_expiry_reminders r
        where r.user_id = fa.user_id
          and r.ends_at = coalesce(fa.ends_at, fa.expires_at)
      )
  loop
    insert into public.ghost_mode_expiry_reminders (user_id, ends_at, dispatched)
    values (v_row.user_id, v_row.ends_at, false)
    on conflict (user_id, ends_at) do nothing;

    if not found then
      continue;
    end if;

    select coalesce(p.ghost_move_visible, true)
    into v_visible
    from public.profiles p
    where p.id = v_row.user_id
    for update;

    select exists (
      select 1
      from public.feature_activations fa
      where fa.user_id = v_row.user_id
        and fa.feature_type = 'ghost_mode'
        and coalesce(fa.ends_at, fa.expires_at) = v_row.ends_at
        and coalesce(fa.ends_at, fa.expires_at) > v_now
        and coalesce(fa.status, 'active') = 'active'
    )
    into v_still_active;

    if not v_still_active or coalesce(v_visible, true) is not false then
      continue;
    end if;

    perform public.splove_dispatch_push_notification(
      v_row.user_id,
      'ghost_ending',
      '/profile?focus=move-visibility'
    );

    update public.ghost_mode_expiry_reminders
    set dispatched = true
    where user_id = v_row.user_id
      and ends_at = v_row.ends_at;

    v_sent := v_sent + 1;
  end loop;

  return v_sent;
end;
$$;

revoke all on function public.splove_dispatch_due_ghost_expiry_reminders(timestamptz)
from public, anon, authenticated;

grant execute on function public.splove_dispatch_due_ghost_expiry_reminders(timestamptz)
to service_role;

comment on function public.splove_dispatch_due_ghost_expiry_reminders(timestamptz) is
  'Au plus un rappel push par fenêtre ghost_mode, dans les 30 dernières minutes. N''envoie rien si le profil est Visible, si la fenêtre n''est plus active, ou s''il n''y a qu''un crédit.';

commit;
