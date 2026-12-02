-- Same as before, but slot 2 never repeats slot 1's kind.
-- Creates the day's 3 goals if missing (deterministic per user and date) and prunes goals older than 7 days.
create or replace function public.ensure_daily_goals(p_user uuid, p_date date) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_fighter text;
  v_tpl text;
  v_tpl1 text;
  v_ids text[];
  v_kind1 text;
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
  select t.kind into v_kind1 from public.goal_templates t where t.id = v_tpl1;
  select array_agg(t.id order by t.id) into v_ids
  from public.goal_templates t where not t.with_fighter and t.kind <> v_kind1;
  v_n := array_length(v_ids, 1);
  insert into public.daily_goals (user_id, date, slot, template_id, fighter, target, xp)
  select p_user, p_date, 1, t.id, null, t.target, t.xp from public.goal_templates t where t.id = v_tpl1
  on conflict do nothing;
  insert into public.daily_goals (user_id, date, slot, template_id, fighter, target, xp)
  select p_user, p_date, 2, t.id, null, t.target, t.xp from public.goal_templates t
  where t.id = v_ids[1 + ((hashtext(p_user::text || p_date::text || '2') % v_n) + v_n) % v_n]
  on conflict do nothing;
end $$;

-- Privileges are unchanged by create or replace; restated for clarity.
revoke execute on function public.ensure_daily_goals(uuid, date) from public, anon, authenticated, service_role;
grant execute on function public.ensure_daily_goals(uuid, date) to service_role;
