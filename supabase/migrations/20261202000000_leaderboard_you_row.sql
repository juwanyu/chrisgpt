-- Leaderboard always includes the caller's own row (with true rank), even when it's below the top 50.
create or replace function get_leaderboard(p_day date, p_player uuid)
returns table (rank bigint, name text, score int, exact int, you boolean, total bigint)
language sql security definer set search_path = public as $$
  with ranked as (
    select row_number() over (order by s.score desc, s.created_at) as rank,
           s.name, s.score, s.exact, s.player = p_player as you,
           count(*) over () as total
    from scores s where s.day = p_day
  )
  select * from ranked where rank <= 50 or you order by rank;
$$;
grant execute on function get_leaderboard to anon;

-- guess log: allow the newer closeness tiers (inserts with 'meaning'/'number' were being rejected)
alter table guesses drop constraint if exists guesses_result_check;
alter table guesses add constraint guesses_result_check
  check (result in ('exact','close','meaning','number','plausible','miss'));
