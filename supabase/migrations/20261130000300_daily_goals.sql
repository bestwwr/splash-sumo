-- Splash Sumo daily goals: generation, progress in apply_match_result, get_daily.

alter table public.match_xp add column goals_completed jsonb not null default '[]'::jsonb;

-- Creates the day's 3 goals if missing (deterministic per user and date) and prunes goals older than 7 days.
create function public.ensure_daily_goals(p_user uuid, p_date date) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_fighter text;
  v_tpl text;
  v_tpl1 text;
  v_ids text[];
  v_n int;
begin
  delete from public.daily_goals where user_id = p_user and date < p_date - 7;
  if exists (select 1 from public.daily_goals where user_id = p_user and date = p_date) then
    return;
  end if;

  select f.fighter into v_fighter
  from (values ('elephant'), ('monkey'), ('turtle')) as f(fighter)
  left join public.fighter_progress fp on fp.user_id = p_user and fp.fighter = f.fighter
  order by coalesce(fp.matches, 0), hashtext(p_user::text || p_date::text || f.fighter), f.fighter
  limit 1;

  select t.id into v_tpl from public.goal_templates t where t.with_fighter
  order by hashtext(p_user::text || p_date::text || '0' || t.id), t.id limit 1;
  insert into public.daily_goals (user_id, date, slot, template_id, fighter, target, xp)
  select p_user, p_date, 0, t.id, v_fighter, t.target, t.xp from public.goal_templates t where t.id = v_tpl
  on conflict do nothing;

  select array_agg(t.id order by t.id) into v_ids from public.goal_templates t where not t.with_fighter;
  v_n := array_length(v_ids, 1);
  v_tpl1 := v_ids[1 + ((hashtext(p_user::text || p_date::text || '1') % v_n) + v_n) % v_n];
  v_ids := array_remove(v_ids, v_tpl1);
  v_n := v_n - 1;
  insert into public.daily_goals (user_id, date, slot, template_id, fighter, target, xp)
  select p_user, p_date, 1, t.id, null, t.target, t.xp from public.goal_templates t where t.id = v_tpl1
  on conflict do nothing;
  insert into public.daily_goals (user_id, date, slot, template_id, fighter, target, xp)
  select p_user, p_date, 2, t.id, null, t.target, t.xp from public.goal_templates t
  where t.id = v_ids[1 + ((hashtext(p_user::text || p_date::text || '2') % v_n) + v_n) % v_n]
  on conflict do nothing;
end $$;

create or replace function public.apply_match_result(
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
  g record;
  v_inc int;
  v_prog int;
  v_goal_xp int := 0;
  v_done jsonb := '[]'::jsonb;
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

  -- Daily goals: only connected matches dated on the player's current daily date.
  if p_connected and v_date = v_daily_date then
    perform public.ensure_daily_goals(p_user, v_date);
    for g in
      select dg.slot, dg.template_id, dg.fighter, dg.target, dg.progress, dg.xp, t.kind
      from public.daily_goals dg join public.goal_templates t on t.id = dg.template_id
      where dg.user_id = p_user and dg.date = v_date and dg.completed_at is null
        and (dg.fighter is null or dg.fighter = p_fighter)
      order by dg.slot
    loop
      v_inc := case g.kind
        when 'play' then 1
        when 'top2' then case when p_place <= 2 then 1 else 0 end
        when 'win' then case when v_win then 1 else 0 end
        when 'shove' then p_shoves_dealt
        when 'survive' then case when p_cause = 'survived' then 1 else 0 end
        when 'online_play' then case when p_mode = 'online' and p_humans >= 2 then 1 else 0 end
        else 0 end;
      continue when v_inc = 0;
      v_prog := least(g.progress + v_inc, g.target);
      update public.daily_goals set
        progress = v_prog,
        completed_at = case when v_prog >= g.target then now() end
      where user_id = p_user and date = v_date and slot = g.slot;
      if v_prog >= g.target then
        v_goal_xp := v_goal_xp + g.xp;
        v_done := v_done || jsonb_build_object('slot', g.slot, 'templateId', g.template_id, 'fighter', g.fighter, 'xp', g.xp);
        if g.fighter is not null then
          insert into public.fighter_progress (user_id, fighter, total_xp, matches) values (p_user, g.fighter, g.xp, 0)
          on conflict (user_id, fighter) do update set total_xp = public.fighter_progress.total_xp + excluded.total_xp;
        end if;
      end if;
    end loop;
    if v_goal_xp > 0 then
      update public.player_progress set total_xp = total_xp + v_goal_xp where user_id = p_user;
    end if;
  end if;

  delete from public.match_xp where user_id = p_user and created_at < now() - interval '30 days';

  insert into public.match_xp (user_id, match_key, breakdown, goal_xp, goals_completed)
  values (p_user, p_match_key, v_xp, v_goal_xp, v_done);

  insert into public.match_history (user_id, mode, difficulty, fighter, place, players, cause, shoves_dealt, duration_ms, xp_gained)
  values (p_user, p_mode, case when p_mode = 'solo' then p_difficulty end, p_fighter, p_place, p_players, p_cause,
          p_shoves_dealt, p_duration_ms, v_xp);

  delete from public.match_history h
  where h.user_id = p_user
    and h.id not in (
      select id from public.match_history where user_id = p_user order by played_at desc, id desc limit 20
    );

  return jsonb_build_object('breakdown', v_xp, 'goalXp', v_goal_xp, 'goalsCompleted', v_done);
end $$;

create or replace function public.record_solo_match(
  p_match_key text, p_fighter text, p_difficulty text, p_place int, p_players int,
  p_cause text, p_shoves_dealt int, p_duration_ms int, p_draw boolean, p_local_date date default null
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
    select jsonb_build_object('breakdown', x.breakdown, 'goalXp', x.goal_xp, 'goalsCompleted', x.goals_completed)
    into v_res from public.match_xp x where x.user_id = v_uid and x.match_key = p_match_key;
    return jsonb_build_object('recorded', false, 'xp', v_res);
  end if;

  v_res := public.apply_match_result(
    v_uid, 'solo', p_fighter, p_difficulty, p_place, p_players, p_cause, p_shoves_dealt, p_duration_ms, p_draw,
    1, p_local_date, true, p_match_key
  );
  return jsonb_build_object('recorded', true, 'xp', v_res);
end $$;


create function public.get_daily(p_local_date date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_date date;
  v_daily date;
  v_used boolean;
begin
  if v_uid is null then
    raise exception 'NOT_SIGNED_IN';
  end if;
  v_date := public.resolve_local_date(p_local_date);
  select daily_date, daily_first_win_used into v_daily, v_used from public.player_progress where user_id = v_uid;
  perform public.ensure_daily_goals(v_uid, v_date);
  return jsonb_build_object(
    'date', v_date,
    'firstWinAvailable', v_daily is null or v_date > v_daily or (v_date = v_daily and not v_used),
    'goals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'slot', g.slot, 'templateId', g.template_id, 'kind', t.kind, 'fighter', g.fighter,
        'target', g.target, 'progress', g.progress, 'completedAt', g.completed_at, 'xp', g.xp
      ) order by g.slot)
      from public.daily_goals g join public.goal_templates t on t.id = g.template_id
      where g.user_id = v_uid and g.date = v_date
    ), '[]'::jsonb)
  );
end $$;

revoke execute on function
  public.ensure_daily_goals(uuid, date),
  public.get_daily(date),
  public.apply_match_result(uuid, text, text, text, int, int, text, int, int, boolean, int, date, boolean, text),
  public.record_solo_match(text, text, text, int, int, text, int, int, boolean, date)
  from public, anon, authenticated, service_role;

grant execute on function public.get_daily(date) to authenticated;
grant execute on function public.record_solo_match(text, text, text, int, int, text, int, int, boolean, date) to authenticated;
grant execute on function public.ensure_daily_goals(uuid, date) to service_role;
