-- Guest merge also merges XP progression. Same signature, so existing grants (service_role only) stay.

create or replace function public.merge_guest_into(p_guest uuid, p_target uuid) returns text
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

  -- Progression: XP adds up; the target keeps its own daily state and goals.
  insert into public.player_progress (user_id, total_xp)
  select p_target, g.total_xp from public.player_progress g where g.user_id = p_guest
  on conflict (user_id) do update
    set total_xp = public.player_progress.total_xp + excluded.total_xp, updated_at = now();

  insert into public.fighter_progress (user_id, fighter, total_xp, matches)
  select p_target, g.fighter, g.total_xp, g.matches from public.fighter_progress g where g.user_id = p_guest
  on conflict (user_id, fighter) do update
    set total_xp = public.fighter_progress.total_xp + excluded.total_xp,
        matches = public.fighter_progress.matches + excluded.matches;

  insert into public.match_xp (user_id, match_key, breakdown, goal_xp, goals_completed, created_at)
  select p_target, match_key, breakdown, goal_xp, goals_completed, created_at
  from public.match_xp where user_id = p_guest
  on conflict do nothing;

  -- Earlier merges into this guest now point at the target.
  update public.merged_users set target_id = p_target where target_id = p_guest;

  delete from public.profiles where user_id = p_guest;
  delete from public.inventory where user_id = p_guest;
  delete from public.player_stats where user_id = p_guest;
  delete from public.match_history where user_id = p_guest;
  delete from public.recorded_matches where user_id = p_guest;
  delete from public.match_xp where user_id = p_guest;
  delete from public.fighter_progress where user_id = p_guest;
  delete from public.player_progress where user_id = p_guest;
  delete from public.daily_goals where user_id = p_guest;

  return 'merged';
end $$;
