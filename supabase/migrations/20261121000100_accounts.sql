-- Splash Sumo accounts: profiles, inventory, stats, history (spec 5.2).
-- Relies on Supabase's auth.users, auth.uid() and the anon/authenticated/service_role roles.

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 12),
  equipped_fighter text not null,
  equipped_skins jsonb not null default '{}',
  difficulty text check (difficulty in ('easy', 'medium', 'hard')),
  arena text,
  updated_at timestamptz not null default now()
);

create table public.inventory (
  user_id uuid not null references auth.users (id) on delete cascade,
  item_id text not null,
  source text not null check (source in ('starter', 'reward', 'purchase', 'merge')),
  acquired_at timestamptz not null default now(),
  primary key (user_id, item_id)
);

create table public.player_stats (
  user_id uuid primary key references auth.users (id) on delete cascade,
  matches int not null default 0,
  wins int not null default 0,
  solo_matches int not null default 0,
  solo_wins int not null default 0,
  online_matches int not null default 0,
  online_wins int not null default 0,
  wins_easy int not null default 0,
  wins_medium int not null default 0,
  wins_hard int not null default 0,
  by_fighter jsonb not null default '{}',
  shoves_dealt int not null default 0,
  times_shoved int not null default 0,
  best_place int,
  current_streak int not null default 0,
  best_streak int not null default 0,
  updated_at timestamptz not null default now()
);

create table public.match_history (
  id bigserial primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  played_at timestamptz not null default now(),
  mode text not null check (mode in ('solo', 'online')),
  difficulty text,
  fighter text not null,
  place int not null,
  players int not null,
  cause text not null check (cause in ('survived', 'shove', 'floor', 'eruption', 'lava_rock')),
  shoves_dealt int not null default 0,
  duration_ms int not null
);
create index match_history_user_played_idx on public.match_history (user_id, played_at desc);

create table public.recorded_matches (
  user_id uuid not null references auth.users (id) on delete cascade,
  match_key text not null,
  unique (user_id, match_key)
);

create table public.merged_users (
  guest_id uuid primary key,
  target_id uuid not null references auth.users (id) on delete cascade,
  merged_at timestamptz not null default now()
);

-- Starter inventory and stats row for every new auth user.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.inventory (user_id, item_id, source)
  values (new.id, 'fighter.elephant', 'starter'),
         (new.id, 'fighter.monkey', 'starter'),
         (new.id, 'fighter.turtle', 'starter');
  insert into public.player_stats (user_id) values (new.id);
  return new;
end $$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- A profile may only equip items the user owns.
create function public.check_profile_equipped() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from public.inventory
    where user_id = new.user_id and item_id = 'fighter.' || new.equipped_fighter
  ) or exists (
    select 1 from jsonb_each_text(new.equipped_skins) s
    where not exists (
      select 1 from public.inventory i where i.user_id = new.user_id and i.item_id = s.value
    )
  ) then
    raise exception 'ITEM_NOT_OWNED';
  end if;
  new.updated_at = now();
  return new;
end $$;

create trigger profiles_check_equipped
before insert or update on public.profiles
for each row execute function public.check_profile_equipped();

-- RLS: every table; players read their own rows, and manage only their profile.
alter table public.profiles enable row level security;
alter table public.inventory enable row level security;
alter table public.player_stats enable row level security;
alter table public.match_history enable row level security;
alter table public.recorded_matches enable row level security;
alter table public.merged_users enable row level security;

revoke all on public.profiles, public.inventory, public.player_stats,
  public.match_history, public.recorded_matches, public.merged_users
  from anon, authenticated;
revoke all on sequence public.match_history_id_seq from anon, authenticated;

grant select on public.profiles, public.inventory, public.player_stats,
  public.match_history, public.recorded_matches to authenticated;
grant select (guest_id, target_id, merged_at) on public.merged_users to authenticated;
grant insert, update on public.profiles to authenticated;

create policy profiles_select_own on public.profiles for select to authenticated using (user_id = auth.uid());
create policy profiles_insert_own on public.profiles for insert to authenticated with check (user_id = auth.uid());
create policy profiles_update_own on public.profiles for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy inventory_select_own on public.inventory for select to authenticated using (user_id = auth.uid());
create policy player_stats_select_own on public.player_stats for select to authenticated using (user_id = auth.uid());
create policy match_history_select_own on public.match_history for select to authenticated using (user_id = auth.uid());
create policy recorded_matches_select_own on public.recorded_matches for select to authenticated using (user_id = auth.uid());
create policy merged_users_select_own on public.merged_users for select to authenticated using (target_id = auth.uid());
