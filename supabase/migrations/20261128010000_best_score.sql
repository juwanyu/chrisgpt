-- Unlimited play: players can submit every game; the leaderboard keeps each player's BEST score of the day.
create or replace function submit_score(p_day date, p_player uuid, p_name text, p_score int, p_exact int, p_wins int)
returns void language sql security definer set search_path = public as $$
  insert into scores (day, player, name, score, exact, wins)
  values (p_day, p_player, left(regexp_replace(p_name, '[^[:alnum:] .''_-]', '', 'g'), 16), p_score, p_exact, p_wins)
  on conflict (day, player) do update
    set name = excluded.name, score = excluded.score, exact = excluded.exact, wins = excluded.wins, created_at = now()
    where excluded.score > scores.score;
$$;
grant execute on function submit_score to anon;

-- how many games have been played (for the "N games played today" line)
create or replace function games_today(p_day date)
returns bigint language sql security definer set search_path = public as $$
  select count(distinct (player, left(round_id, 4))) from guesses where day = p_day and round_id like 'g%';
$$;
grant execute on function games_today to anon;
