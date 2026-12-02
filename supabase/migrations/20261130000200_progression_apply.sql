-- Splash Sumo progression: apply XP when a match is recorded (replaces the stats-only functions).

drop function public.record_solo_match(text, text, text, int, int, text, int, int, boolean);
drop function public.record_online_match(text, jsonb);
drop function public.apply_match_result(uuid, text, text, text, int, int, text, int, int, boolean);

-- Validates one result, applies it to counters, history and XP. Not callable by API roles.
-- Returns { breakdown, goalXp, goalsCompleted } (goals are filled in by a later migration).
create function public.apply_match_result(
  p_user uuid, p_mode text, p_fighter text, p_difficulty text, p_place int, p_players int,
  p_cause text, p_shoves_dealt int, p_duration_ms int, p_draw boolean,
  p_humans int, p_local_date date, p_connected boolean, p_match_key text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_win boolean;
  v_shoved int;
  v_date date;
  v_daily_date date;
  v_used boolean;
  v_avail boolean;
  v_xp jsonb;
  v_total int;
begin
  if p_fighter is null or p_fighter not in ('elephant', 'monkey', 'turtle')
     or p_mode is null or p_mode not in ('solo', 'online')
     or p_difficulty is null or p_difficulty not in ('easy', 'medium', 'hard')
     or p_players is null or p_players < 2 or p_players > 4
     or p_humans is null or p_humans < 1 or p_humans > p_players
     or p_connected is null
     or p_match_key is null or char_length(p_match_key) not between 1 and 100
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
    wins_easy = s.wins_easy + case when p_mode = 'solo' and v_win and p_difficulty = 'easy' then 1 else 0 end,
    wins_medium = s.wins_medium + case when p_mode = 'solo' and v_win and p_difficulty = 'medium' then 1 else 0 end,
    wins_hard = s.wins_hard + case when p_mode = 'solo' and v_win and p_difficulty = 'hard' then 1 else 0 end,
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

  -- XP: first win of the day state lives on player_progress (row locked for the update).
  v_date := public.resolve_local_date(p_local_date);
  insert into public.player_progress (user_id) values (p_user) on conflict do nothing;
  select daily_date, daily_first_win_used into v_daily_date, v_used
  from public.player_progress where user_id = p_user for update;

  if v_daily_date is null or v_date > v_daily_date then
    v_daily_date := v_date;
    v_used := false;
  end if;
  v_avail := v_date = v_daily_date and not v_used;

  v_xp := public.xp_for_match(
    p_mode, p_difficulty, p_humans, p_place, p_draw, p_shoves_dealt, p_connected, v_avail
  );
  v_total := (v_xp ->> 'total')::int;
  if (v_xp ->> 'firstWinDoubled')::boolean then
    v_used := true;
  end if;

  update public.player_progress set
    total_xp = total_xp + v_total, daily_date = v_daily_date, daily_first_win_used = v_used, updated_at = now()
  where user_id = p_user;

  insert into public.fighter_progress (user_id, fighter, total_xp, matches) values (p_user, p_fighter, v_total, 1)
  on conflict (user_id, fighter) do update set
    total_xp = public.fighter_progress.total_xp + excluded.total_xp,
    matches = public.fighter_progress.matches + 1;

  delete from public.match_xp where user_id = p_user and created_at < now() - interval '30 days';
  insert into public.match_xp (user_id, match_key, breakdown, goal_xp) values (p_user, p_match_key, v_xp, 0)
  on conflict do nothing;

  insert into public.match_history (user_id, mode, difficulty, fighter, place, players, cause, shoves_dealt, duration_ms, xp_gained)
  values (p_user, p_mode, case when p_mode = 'solo' then p_difficulty end, p_fighter, p_place, p_players, p_cause,
          p_shoves_dealt, p_duration_ms, v_xp);

  delete from public.match_history h
  where h.user_id = p_user
    and h.id not in (
      select id from public.match_history where user_id = p_user order by played_at desc, id desc limit 20
    );

  return jsonb_build_object('breakdown', v_xp, 'goalXp', 0, 'goalsCompleted', '[]'::jsonb);
end $$;

create function public.record_solo_match(
  p_match_key text, p_fighter text, p_difficulty text, p_place int, p_players int,
  p_cause text, p_shoves_dealt int, p_duration_ms int, p_draw boolean, p_local_date date
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_new int;
  v_res jsonb;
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
    select jsonb_build_object('breakdown', x.breakdown, 'goalXp', x.goal_xp, 'goalsCompleted', '[]'::jsonb)
    into v_res from public.match_xp x where x.user_id = v_uid and x.match_key = p_match_key;
    return jsonb_build_object('recorded', false, 'xp', v_res);
  end if;

  v_res := public.apply_match_result(
    v_uid, 'solo', p_fighter, p_difficulty, p_place, p_players, p_cause, p_shoves_dealt, p_duration_ms, p_draw,
    1, p_local_date, true, p_match_key
  );
  return jsonb_build_object('recorded', true, 'xp', v_res);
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
      v_user, 'online', r ->> 'fighter', r ->> 'difficulty', (r ->> 'place')::int, (r ->> 'players')::int,
      r ->> 'cause', (r ->> 'shoves_dealt')::int, (r ->> 'duration_ms')::int, (r ->> 'draw')::boolean,
      (r ->> 'humans')::int, (r ->> 'local_date')::date, (r ->> 'connected_at_end')::boolean, p_match_key
    );
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

revoke execute on function
  public.apply_match_result(uuid, text, text, text, int, int, text, int, int, boolean, int, date, boolean, text),
  public.record_solo_match(text, text, text, int, int, text, int, int, boolean, date),
  public.record_online_match(text, jsonb)
  from public, anon, authenticated, service_role;

grant execute on function public.record_solo_match(text, text, text, int, int, text, int, int, boolean, date) to authenticated;
grant execute on function public.record_online_match(text, jsonb) to service_role;
