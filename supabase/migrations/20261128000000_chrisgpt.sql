-- ChrisGPT backend. Tables are private (RLS on, no policies); the browser can only call the
-- four SECURITY DEFINER functions below with the public anon key.

create table if not exists scores (
  day        date not null,
  player     uuid not null,
  name       text not null check (char_length(name) between 1 and 16),
  score      int  not null check (score between 0 and 1700),
  exact      int  not null check (exact between 0 and 7),
  wins       int  not null default 0 check (wins between 0 and 7),
  created_at timestamptz not null default now(),
  primary key (day, player)
);

-- every guess, for the human-vs-ChrisGPT analysis (Shannon's guessing game, Fano bound, logistic regression)
create table if not exists guesses (
  id         bigserial primary key,
  day        date not null,
  round_id   text not null check (char_length(round_id) <= 40),
  tier       text not null check (tier in ('EASY','MEDIUM','HARD','IMPOSSIBLE')),
  player     uuid not null,
  guess      text not null check (char_length(guess) <= 24),
  result     text not null check (result in ('exact','close','plausible','miss')),
  points     int  not null check (points between 0 and 500),
  bot_points int  not null check (bot_points between 0 and 500),
  ms         int  check (ms between 0 and 60000),
  created_at timestamptz not null default now()
);

-- one-question AI-literacy check, before and after playing
create table if not exists survey (
  id         bigserial primary key,
  player     uuid not null,
  day        date not null,
  phase      text not null check (phase in ('pre','post')),
  answer     text not null check (answer in ('understands','predicts','searches','unsure')),
  created_at timestamptz not null default now(),
  unique (player, day, phase)
);

alter table scores  enable row level security;
alter table guesses enable row level security;
alter table survey  enable row level security;

create or replace function get_leaderboard(p_day date, p_player uuid)
returns table (rank bigint, name text, score int, exact int, you boolean, total bigint)
language sql security definer set search_path = public as $$
  select row_number() over (order by s.score desc, s.created_at) as rank,
         s.name, s.score, s.exact, s.player = p_player as you,
         count(*) over () as total
  from scores s where s.day = p_day
  order by s.score desc, s.created_at limit 50;
$$;

create or replace function submit_score(p_day date, p_player uuid, p_name text, p_score int, p_exact int, p_wins int)
returns void language sql security definer set search_path = public as $$
  insert into scores (day, player, name, score, exact, wins)
  values (p_day, p_player, left(regexp_replace(p_name, '[^[:alnum:] .''_-]', '', 'g'), 16), p_score, p_exact, p_wins)
  on conflict (day, player) do nothing;   -- first game of the day counts
$$;

create or replace function log_guess(p_day date, p_round text, p_tier text, p_player uuid, p_guess text,
                                     p_result text, p_points int, p_bot int, p_ms int)
returns void language sql security definer set search_path = public as $$
  insert into guesses (day, round_id, tier, player, guess, result, points, bot_points, ms)
  values (p_day, p_round, p_tier, p_player, left(lower(p_guess), 24), p_result, p_points, p_bot, p_ms);
$$;

create or replace function log_survey(p_player uuid, p_day date, p_phase text, p_answer text)
returns void language sql security definer set search_path = public as $$
  insert into survey (player, day, phase, answer) values (p_player, p_day, p_phase, p_answer)
  on conflict (player, day, phase) do nothing;
$$;

revoke all on scores, guesses, survey from anon, authenticated;
grant execute on function get_leaderboard, submit_score, log_guess, log_survey to anon;

-- aggregate answers so the end screen can show "before vs after" across all players
create or replace function survey_stats()
returns table (phase text, answer text, n bigint)
language sql security definer set search_path = public as $$
  select phase, answer, count(*) from survey group by phase, answer;
$$;
grant execute on function survey_stats to anon;

-- study-mode recall quiz: a within-player randomized experiment (practiced vs held-out terms)
create table if not exists quiz (
  id         bigserial primary key,
  day        date not null,
  player     uuid not null,
  lecture    text not null check (lecture ~ '^L[0-9]{2}$'),
  term       text not null check (char_length(term) <= 24),
  practiced  boolean not null,
  correct    boolean not null,
  ms         int check (ms between 0 and 600000),
  created_at timestamptz not null default now()
);
alter table quiz enable row level security;
revoke all on quiz from anon, authenticated;

create or replace function log_quiz(p_day date, p_player uuid, p_lecture text, p_term text, p_practiced boolean, p_correct boolean, p_ms int)
returns void language sql security definer set search_path = public as $$
  insert into quiz (day, player, lecture, term, practiced, correct, ms)
  values (p_day, p_player, p_lecture, left(p_term, 24), p_practiced, p_correct, p_ms);
$$;

create or replace function quiz_stats()
returns table (practiced boolean, n bigint, correct bigint, players bigint)
language sql security definer set search_path = public as $$
  select practiced, count(*), count(*) filter (where correct), count(distinct player) from quiz group by practiced;
$$;
grant execute on function log_quiz, quiz_stats to anon;
