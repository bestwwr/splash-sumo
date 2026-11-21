-- Splash Sumo accounts: stats recording, online stats, guest merge, keep-alive.
-- All writes to stats tables go through these security definer functions.

-- Validates one result and applies it to the user's counters and history.
-- Shared by solo and online recording; not callable by API roles.
create function public.apply_match_result(
  p_user uuid, p_mode text, p_fighter text, p_difficulty text, p_place int, p_players int,
  p_cause text, p_shoves_dealt int, p_duration_ms int, p_draw boolean
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_win boolean;
  v_shoved int;
begin
  if p_fighter is null or p_fighter not in ('elephant', 'monkey', 'turtle')
     or (p_mode = 'solo' and (p_difficulty is null or p_difficulty not in ('easy', 'medium', 'hard')))
     or (p_mode = 'online' and p_difficulty is not null)
     or p_players is null or p_players < 2 or p_players > 4
     or p_place is null or p_place < 1 or p_place > p_players
     or p_shoves_dealt is null or p_shoves_dealt < 0 or p_shoves_dealt > 3
     or p_duration_ms is null or p_duration_ms < 1 or p_duration_ms > 600000
     or p_cause is null or p_cause not in ('survived', 'shove', 'floor', 'eruption', 'lava_rock')
     or p_draw is null then
    raise exception 'BAD_INPUT';
  end if;

  v_win := p_place = 1 and not p_draw;
  v_shoved := case when p_cause = 'shove' then 1 else 0 end;

  insert into public.player_stats (user_id) values (p_user) on conflict do nothing;

  update public.player_stats s set
    matches = s.matches + 1,
    wins = s.wins + case when v_win then 1 else 0 end,
    solo_matches = s.solo_matches + case when p_mode = 'solo' then 1 else 0 end,
    solo_wins = s.solo_wins + case when p_mode = 'solo' and v_win then 1 else 0 end,
    online_matches = s.online_matches + case when p_mode = 'online' then 1 else 0 end,
    online_wins = s.online_wins + case when p_mode = 'online' and v_win then 1 else 0 end,
    wins_easy = s.wins_easy + case when v_win and p_difficulty = 'easy' then 1 else 0 end,
    wins_medium = s.wins_medium + case when v_win and p_difficulty = 'medium' then 1 else 0 end,
    wins_hard = s.wins_hard + case when v_win and p_difficulty = 'hard' then 1 else 0 end,
    by_fighter = jsonb_set(
      s.by_fighter, array[p_fighter],
      jsonb_build_object(
        'm', coalesce((s.by_fighter -> p_fighter ->> 'm')::int, 0) + 1,
        'w', coalesce((s.by_fighter -> p_fighter ->> 'w')::int, 0) + case when v_win then 1 else 0 end
      )
    ),
    shoves_dealt = s.shoves_dealt + p_shoves_dealt,
    times_shoved = s.times_shoved + v_shoved,
    best_place = least(coalesce(s.best_place, p_place), p_place),
    current_streak = case when v_win then s.current_streak + 1 else 0 end,
    best_streak = greatest(s.best_streak, case when v_win then s.current_streak + 1 else 0 end),
    updated_at = now()
  where s.user_id = p_user;

  insert into public.match_history (user_id, mode, difficulty, fighter, place, players, cause, shoves_dealt, duration_ms)
  values (p_user, p_mode, p_difficulty, p_fighter, p_place, p_players, p_cause, p_shoves_dealt, p_duration_ms);

  delete from public.match_history h
  where h.user_id = p_user
    and h.id not in (
      select id from public.match_history where user_id = p_user order by played_at desc, id desc limit 20
    );
end $$;

create function public.record_solo_match(
  p_match_key text, p_fighter text, p_difficulty text, p_place int, p_players int,
  p_cause text, p_shoves_dealt int, p_duration_ms int, p_draw boolean
) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_new int;
begin
  if v_uid is null then
    raise exception 'NOT_SIGNED_IN';
  end if;
  if p_match_key is null or char_length(p_match_key) not between 1 and 100 then
    raise exception 'BAD_INPUT';
  end if;

  insert into public.recorded_matches (user_id, match_key) values (v_uid, p_match_key)
  on conflict do nothing;
  get diagnostics v_new = row_count;
  if v_new = 0 then
    return false;
  end if;

  perform public.apply_match_result(
    v_uid, 'solo', p_fighter, p_difficulty, p_place, p_players, p_cause, p_shoves_dealt, p_duration_ms, p_draw
  );
  return true;
end $$;

create function public.record_online_match(p_match_key text, p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare
  r jsonb;
  v_user uuid;
  v_new int;
  v_count int := 0;
begin
  if p_match_key is null or char_length(p_match_key) not between 1 and 100
     or p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'BAD_INPUT';
  end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    v_user := (r ->> 'user_id')::uuid;
    v_user := coalesce((select m.target_id from public.merged_users m where m.guest_id = v_user), v_user);
    continue when not exists (select 1 from auth.users u where u.id = v_user);

    insert into public.recorded_matches (user_id, match_key) values (v_user, p_match_key)
    on conflict do nothing;
    get diagnostics v_new = row_count;
    continue when v_new = 0;

    perform public.apply_match_result(
      v_user, 'online', r ->> 'fighter', null, (r ->> 'place')::int, (r ->> 'players')::int,
      r ->> 'cause', (r ->> 'shoves_dealt')::int, (r ->> 'duration_ms')::int, (r ->> 'draw')::boolean
    );
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

create function public.merge_guest_into(p_guest uuid, p_target uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_new int;
begin
  if p_guest is null or p_target is null or p_guest = p_target then
    raise exception 'BAD_INPUT';
  end if;

  -- The merged_users row doubles as the idempotency guard (primary key on guest_id).
  insert into public.merged_users (guest_id, target_id) values (p_guest, p_target)
  on conflict do nothing;
  get diagnostics v_new = row_count;
  if v_new = 0 then
    return 'already';
  end if;

  insert into public.player_stats (user_id) values (p_target) on conflict do nothing;

  update public.player_stats t set
    matches = t.matches + g.matches,
    wins = t.wins + g.wins,
    solo_matches = t.solo_matches + g.solo_matches,
    solo_wins = t.solo_wins + g.solo_wins,
    online_matches = t.online_matches + g.online_matches,
    online_wins = t.online_wins + g.online_wins,
    wins_easy = t.wins_easy + g.wins_easy,
    wins_medium = t.wins_medium + g.wins_medium,
    wins_hard = t.wins_hard + g.wins_hard,
    by_fighter = coalesce((
      select jsonb_object_agg(f.key, jsonb_build_object('m', f.m, 'w', f.w))
      from (
        select e.key, sum((e.value ->> 'm')::int) as m, sum((e.value ->> 'w')::int) as w
        from (
          select * from jsonb_each(t.by_fighter)
          union all
          select * from jsonb_each(g.by_fighter)
        ) e
        group by e.key
      ) f
    ), '{}'::jsonb),
    shoves_dealt = t.shoves_dealt + g.shoves_dealt,
    times_shoved = t.times_shoved + g.times_shoved,
    best_place = case
      when t.best_place is null then g.best_place
      when g.best_place is null then t.best_place
      else least(t.best_place, g.best_place) end,
    best_streak = greatest(t.best_streak, g.best_streak),
    updated_at = now()
  from public.player_stats g
  where t.user_id = p_target and g.user_id = p_guest;

  update public.match_history set user_id = p_target where user_id = p_guest;
  delete from public.match_history h
  where h.user_id = p_target
    and h.id not in (
      select id from public.match_history where user_id = p_target order by played_at desc, id desc limit 20
    );

  insert into public.inventory (user_id, item_id, source)
  select p_target, i.item_id, 'merge' from public.inventory i where i.user_id = p_guest
  on conflict do nothing;

  insert into public.profiles (user_id, nickname, equipped_fighter, equipped_skins, difficulty, arena)
  select p_target, g.nickname, g.equipped_fighter, g.equipped_skins, g.difficulty, g.arena
  from public.profiles g where g.user_id = p_guest
  on conflict do nothing;

  insert into public.recorded_matches (user_id, match_key)
  select p_target, match_key from public.recorded_matches where user_id = p_guest
  on conflict do nothing;

  -- Earlier merges into this guest now point at the target.
  update public.merged_users set target_id = p_target where target_id = p_guest;

  delete from public.profiles where user_id = p_guest;
  delete from public.inventory where user_id = p_guest;
  delete from public.player_stats where user_id = p_guest;
  delete from public.match_history where user_id = p_guest;
  delete from public.recorded_matches where user_id = p_guest;

  return 'merged';
end $$;

create function public.keepalive() returns int
language sql security definer set search_path = public as $$ select 1 $$;

-- Supabase grants EXECUTE on new functions to API roles by default; take it all back, then grant exactly.
revoke execute on function
  public.apply_match_result(uuid, text, text, text, int, int, text, int, int, boolean),
  public.record_solo_match(text, text, text, int, int, text, int, int, boolean),
  public.record_online_match(text, jsonb),
  public.merge_guest_into(uuid, uuid),
  public.keepalive()
  from public, anon, authenticated, service_role;

grant execute on function public.record_solo_match(text, text, text, int, int, text, int, int, boolean) to authenticated;
grant execute on function public.record_online_match(text, jsonb) to service_role;
grant execute on function public.merge_guest_into(uuid, uuid) to service_role;
grant execute on function public.keepalive() to service_role;
