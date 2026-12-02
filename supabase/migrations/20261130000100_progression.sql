-- Splash Sumo progression: XP, fighter levels, daily goals.
-- Writes go through security definer functions; API roles only read their own rows.

create table public.player_progress (
  user_id uuid primary key references auth.users (id) on delete cascade,
  total_xp int not null default 0,
  daily_date date,
  daily_first_win_used boolean not null default false,
  updated_at timestamptz not null default now()
);

create table public.fighter_progress (
  user_id uuid not null references auth.users (id) on delete cascade,
  fighter text not null,
  total_xp int not null default 0,
  matches int not null default 0,
  primary key (user_id, fighter)
);

create table public.match_xp (
  user_id uuid not null references auth.users (id) on delete cascade,
  match_key text not null,
  breakdown jsonb not null,
  goal_xp int not null default 0,
  created_at timestamptz not null default now(),
  primary key (user_id, match_key)
);

create table public.goal_templates (
  id text primary key,
  kind text not null check (kind in ('play', 'top2', 'win', 'shove', 'survive', 'online_play')),
  target int not null check (target > 0),
  with_fighter boolean not null,
  xp int not null
);

insert into public.goal_templates (id, kind, target, with_fighter, xp) values
  ('play_3', 'play', 3, false, 40),
  ('play_5', 'play', 5, false, 70),
  ('top2_3', 'top2', 3, false, 70),
  ('win_1', 'win', 1, false, 40),
  ('win_3', 'win', 3, false, 100),
  ('shove_5', 'shove', 5, false, 70),
  ('shove_10', 'shove', 10, false, 100),
  ('survive_2', 'survive', 2, false, 70),
  ('online_2', 'online_play', 2, false, 100),
  ('with_play_3', 'play', 3, true, 40),
  ('with_win_1', 'win', 1, true, 70);

create table public.daily_goals (
  user_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  slot int not null check (slot between 0 and 2),
  template_id text not null references public.goal_templates (id),
  fighter text,
  target int not null,
  progress int not null default 0,
  completed_at timestamptz,
  xp int not null,
  primary key (user_id, date, slot)
);

alter table public.match_history add column xp_gained jsonb;

alter table public.player_progress enable row level security;
alter table public.fighter_progress enable row level security;
alter table public.match_xp enable row level security;
alter table public.goal_templates enable row level security;
alter table public.daily_goals enable row level security;

revoke all on public.player_progress, public.fighter_progress, public.match_xp,
  public.goal_templates, public.daily_goals from anon, authenticated;

grant select on public.player_progress, public.fighter_progress, public.match_xp,
  public.daily_goals to authenticated;
grant select on public.goal_templates to anon, authenticated;

create policy player_progress_select_own on public.player_progress for select to authenticated using (user_id = auth.uid());
create policy fighter_progress_select_own on public.fighter_progress for select to authenticated using (user_id = auth.uid());
create policy match_xp_select_own on public.match_xp for select to authenticated using (user_id = auth.uid());
create policy daily_goals_select_own on public.daily_goals for select to authenticated using (user_id = auth.uid());
create policy goal_templates_select_all on public.goal_templates for select to anon, authenticated using (true);

-- Client-supplied local date, accepted only within +-14 h of UTC "today"; else the UTC date.
create function public.resolve_local_date(p_local date) returns date
language sql stable set search_path = public as $$
  select case
    when p_local is not null
     and p_local >= ((now() at time zone 'utc') - interval '14 hours')::date
     and p_local <= ((now() at time zone 'utc') + interval '14 hours')::date
    then p_local
    else (now() at time zone 'utc')::date
  end;
$$;

-- Mirrors computeMatchXp in packages/shared/src/xp.ts. Rounding is half-up (like Math.round).
create function public.xp_for_match(
  p_mode text, p_difficulty text, p_humans int, p_place int, p_draw boolean,
  p_shoves int, p_connected boolean, p_first_win_available boolean
) returns jsonb
language plpgsql immutable set search_path = public as $$
declare
  v_mult numeric;
  v_place int;
  v_shoves int;
  v_idx int;
  v_match int;
  v_doubled boolean;
begin
  v_mult := case
    when p_mode = 'online' and p_humans >= 2 then 1.5
    when p_difficulty = 'easy' then 0.5
    when p_difficulty = 'hard' then 1.25
    else 1
  end;
  if not p_connected then
    return jsonb_build_object('base', 20, 'place', 0, 'shoves', 0, 'multiplier', v_mult,
      'firstWinDoubled', false, 'total', floor(20 * v_mult + 0.5)::int);
  end if;
  v_idx := case when p_draw then 2 else least(greatest(p_place, 1), 4) end;
  v_place := (array[30, 15, 5, 0])[v_idx];
  v_shoves := least(greatest(p_shoves, 0), 5) * 10;
  v_match := floor((20 + v_place + v_shoves) * v_mult + 0.5)::int;
  v_doubled := p_place = 1 and not p_draw and coalesce(p_first_win_available, false);
  return jsonb_build_object('base', 20, 'place', v_place, 'shoves', v_shoves, 'multiplier', v_mult,
    'firstWinDoubled', v_doubled, 'total', case when v_doubled then v_match * 2 else v_match end);
end;
$$;

revoke execute on function public.xp_for_match(text, text, int, int, boolean, int, boolean, boolean),
  public.resolve_local_date(date) from public, anon, authenticated;
grant execute on function public.xp_for_match(text, text, int, int, boolean, int, boolean, boolean),
  public.resolve_local_date(date) to service_role;
