-- Splash Sumo progression hardening:
-- * one bad client-sent local_date (e.g. '2026-02-30') must not abort a whole online batch: parse it safely and let
--   resolve_local_date fall back to the UTC date;
-- * rows from a Worker deployed before the XP feature (no humans / difficulty / connected_at_end / local_date keys)
--   are still recorded, with defaults humans 1, difficulty 'medium', connected_at_end true. A key that is present
--   but null is still BAD_INPUT (a bug in the current Worker, not an old one).

-- Text to date; null when the text is not a real calendar date. Never raises.
create function public.safe_date(p text) returns date
language plpgsql stable set search_path = public as $$
begin
  return p::date;
exception when others then
  return null;
end $$;

revoke execute on function public.safe_date(text) from public, anon, authenticated;
grant execute on function public.safe_date(text) to service_role;

create or replace function public.record_online_match(p_match_key text, p_rows jsonb) returns int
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
      v_user, 'online', r ->> 'fighter',
      case when r ? 'difficulty' then r ->> 'difficulty' else 'medium' end,
      (r ->> 'place')::int, (r ->> 'players')::int,
      r ->> 'cause', (r ->> 'shoves_dealt')::int, (r ->> 'duration_ms')::int, (r ->> 'draw')::boolean,
      case when r ? 'humans' then (r ->> 'humans')::int else 1 end,
      public.safe_date(r ->> 'local_date'),
      case when r ? 'connected_at_end' then (r ->> 'connected_at_end')::boolean else true end,
      p_match_key
    );
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

revoke execute on function public.record_online_match(text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.record_online_match(text, jsonb) to service_role;
