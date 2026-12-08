-- Run this whole file in the Supabase SQL editor (safe to re-run).
-- To add a host: Authentication > Users > Add user (email + password, auto-confirm), then run:
--   insert into public.hosts (user_id) select id from auth.users where email = 'host@example.com';
-- Also enable: Authentication > Providers > Anonymous Sign-Ins (players use these).

create extension if not exists pgcrypto;

-- ───────── Tables ─────────
create table if not exists public.quizzes (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null default auth.uid() references auth.users on delete cascade,
  title text not null,
  description text not null default '',
  join_code text unique not null,
  status text not null default 'draft' check (status in ('draft','lobby','live','finished')),
  phase text not null default 'question' check (phase in ('question','reveal')),
  current_index int not null default -1,
  question_count int not null default 0,
  question_started_at timestamptz,
  settings jsonb not null default '{}',
  created_at timestamptz not null default now()
);
alter table public.quizzes add column if not exists paused_at timestamptz;
alter table public.quizzes add column if not exists announcement jsonb;

create or replace function public.gen_join_code() returns text language plpgsql as $$
declare c text; chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  loop
    c := '';
    for i in 1..6 loop c := c || substr(chars, 1 + floor(random() * length(chars))::int, 1); end loop;
    exit when not exists (select 1 from public.quizzes where join_code = c);
  end loop;
  return c;
end $$;
alter table public.quizzes alter column join_code set default public.gen_join_code();

create or replace function public.gen_pin() returns text language plpgsql as $$
declare c text := ''; chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  for i in 1..6 loop c := c || substr(chars, 1 + floor(random() * length(chars))::int, 1); end loop;
  return c;
end $$;

create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes on delete cascade,
  idx int not null,
  type text not null,
  prompt text not null default '',
  image_url text,
  options jsonb not null default '[]',      -- [{id, text, image_url}]
  extra jsonb not null default '[]',        -- matching: shuffled right-hand items [{id, text}]
  time_limit int not null default 20 check (time_limit between 5 and 300),
  points int not null default 1000 check (points between 0 and 10000)
);
alter table public.questions add column if not exists extra jsonb not null default '[]';
alter table public.questions add column if not exists is_mvp boolean not null default false;
alter table public.questions drop constraint if exists questions_type_check;
alter table public.questions add constraint questions_type_check
  check (type in ('single','multiple','true_false','text','number','ordering','matching','pin'));
create index if not exists questions_quiz_idx on public.questions (quiz_id, idx);

-- Answer keys are kept apart so players can never select them.
-- {correct:[ids]} | {accepted:[..], case_sensitive} | {value, tolerance} | {order:[ids]} | {pairs:{leftId:rightId}} | {x,y,radius,aspect}
create table if not exists public.question_keys (
  question_id uuid primary key references public.questions on delete cascade,
  key jsonb not null
);

create table if not exists public.players (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  name text not null check (char_length(name) between 1 and 20),
  score int not null default 0,
  joined_at timestamptz not null default now()
);
alter table public.players add column if not exists violations int not null default 0;
alter table public.players add column if not exists team int;
alter table public.players add column if not exists streak int not null default 0;
alter table public.players add column if not exists job_class text;
alter table public.players add column if not exists class_shield boolean not null default false;
alter table public.players add column if not exists mulligan_used boolean not null default false;
alter table public.players add column if not exists skill_used boolean not null default false;
-- Duplicate-join protection: one seat per device identity AND one per (case-insensitive) name.
create unique index if not exists players_quiz_user_uq on public.players (quiz_id, user_id);
create unique index if not exists players_quiz_name_uq on public.players (quiz_id, lower(name));

-- Rejoin PINs are never selectable by clients (no RLS policies on this table).
create table if not exists public.player_secrets (
  player_id uuid primary key references public.players on delete cascade,
  pin text not null,
  attempts int not null default 0
);

create table if not exists public.bans (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes on delete cascade,
  user_id uuid not null,
  name_lower text not null
);
create index if not exists bans_quiz_idx on public.bans (quiz_id);

create table if not exists public.answers (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes on delete cascade,
  question_id uuid not null references public.questions on delete cascade,
  player_id uuid not null references public.players on delete cascade,
  user_id uuid not null,
  answer jsonb not null,
  is_correct boolean not null,
  points int not null,
  elapsed_ms int not null,
  created_at timestamptz not null default now(),
  unique (question_id, player_id)
);
alter table public.answers add column if not exists bonus int not null default 0;
alter table public.answers add column if not exists skipped boolean not null default false;
alter table public.answers add column if not exists base_points int not null default 0;
alter table public.answers add column if not exists class_proc text;
create index if not exists answers_quiz_idx on public.answers (quiz_id);

-- Card hands are kept apart from `players` (which every player can read) so hands stay private.
create table if not exists public.player_hands (
  player_id uuid primary key references public.players on delete cascade,
  cards jsonb not null default '{}'
);

-- One card per player per question. Hostile effects target another player; self cards target the caster.
create table if not exists public.card_effects (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes on delete cascade,
  question_id uuid not null references public.questions on delete cascade,
  source_player_id uuid not null references public.players on delete cascade,
  target_player_id uuid not null references public.players on delete cascade,
  kind text not null,
  status text not null,
  blocked boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  data jsonb not null default '{}'
);
alter table public.card_effects drop constraint if exists card_effects_question_id_source_player_id_key;
create unique index if not exists card_effects_one_card_per_q
  on public.card_effects (question_id, source_player_id)
  where kind not like 'class_%';
create unique index if not exists card_effects_one_hostile
  on public.card_effects (question_id, target_player_id)
  where source_player_id <> target_player_id and not blocked;
create index if not exists card_effects_quiz_idx on public.card_effects (quiz_id);

-- Archived snapshots of finished matches so resetting/editing a quiz never loses past results.
create table if not exists public.match_history (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid references public.quizzes on delete set null,
  host_id uuid not null references auth.users on delete cascade,
  quiz_title text not null,
  played_at timestamptz not null default now(),
  player_count int not null default 0,
  question_count int not null default 0,
  winner_name text,
  winner_score int not null default 0,
  avg_score int not null default 0,
  standings jsonb not null default '[]',
  awards jsonb
);
create index if not exists match_history_host_idx on public.match_history (host_id, played_at desc);

-- ───────── Host allowlist ─────────
create table if not exists public.hosts (
  user_id uuid primary key references auth.users on delete cascade
);
alter table public.hosts enable row level security;
create or replace function public.is_allowed_host() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from hosts where user_id = auth.uid())
$$;

-- ───────── Helpers (security definer avoids RLS recursion) ─────────
create or replace function public.is_host(p_quiz uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from quizzes where id = p_quiz and host_id = auth.uid()) and public.is_allowed_host()
$$;

create or replace function public.is_player(p_quiz uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from players where quiz_id = p_quiz and user_id = auth.uid())
$$;

create or replace function public.owns_player(p_player uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from players where id = p_player and user_id = auth.uid())
$$;

create or replace function public.can_see_question(p_quiz uuid, p_idx int) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_player(p_quiz) and exists (
    select 1 from quizzes q where q.id = p_quiz
      and (q.status = 'finished' or (q.status = 'live' and p_idx <= q.current_index)))
$$;

-- ───────── RLS ─────────
alter table public.quizzes enable row level security;
alter table public.questions enable row level security;
alter table public.question_keys enable row level security;
alter table public.players enable row level security;
alter table public.answers enable row level security;
alter table public.player_secrets enable row level security;
alter table public.bans enable row level security;
alter table public.player_hands enable row level security;
alter table public.card_effects enable row level security;
alter table public.match_history enable row level security;

drop policy if exists bans_host_select on public.bans;
create policy bans_host_select on public.bans for select to authenticated
  using (public.is_host(quiz_id));

drop policy if exists match_history_host_all on public.match_history;
create policy match_history_host_all on public.match_history for all to authenticated
  using (host_id = auth.uid() and public.is_allowed_host())
  with check (host_id = auth.uid() and public.is_allowed_host());

-- Targets may read effects aimed at them (this is what drives realtime delivery); hands have no policies.
drop policy if exists card_effects_host_select on public.card_effects;
create policy card_effects_host_select on public.card_effects for select to authenticated
  using (public.is_host(quiz_id));
drop policy if exists card_effects_target_select on public.card_effects;
create policy card_effects_target_select on public.card_effects for select to authenticated
  using (public.owns_player(target_player_id));

drop policy if exists hosts_self on public.hosts;
create policy hosts_self on public.hosts for select to authenticated using (user_id = auth.uid());

drop policy if exists quizzes_host_all on public.quizzes;
create policy quizzes_host_all on public.quizzes for all to authenticated
  using (host_id = auth.uid() and public.is_allowed_host())
  with check (host_id = auth.uid() and public.is_allowed_host());
drop policy if exists quizzes_player_select on public.quizzes;
create policy quizzes_player_select on public.quizzes for select to authenticated
  using (public.is_player(id));

drop policy if exists questions_host_all on public.questions;
create policy questions_host_all on public.questions for all to authenticated
  using (public.is_host(quiz_id)) with check (public.is_host(quiz_id));
drop policy if exists questions_player_select on public.questions;
create policy questions_player_select on public.questions for select to authenticated
  using (public.can_see_question(quiz_id, idx));

drop policy if exists keys_host_all on public.question_keys;
create policy keys_host_all on public.question_keys for all to authenticated
  using (exists (select 1 from questions q where q.id = question_id and public.is_host(q.quiz_id)))
  with check (exists (select 1 from questions q where q.id = question_id and public.is_host(q.quiz_id)));

drop policy if exists players_select on public.players;
create policy players_select on public.players for select to authenticated
  using (public.is_host(quiz_id) or public.is_player(quiz_id));
drop policy if exists players_host_delete on public.players;
create policy players_host_delete on public.players for delete to authenticated
  using (public.is_host(quiz_id));

-- Players read their own answer only through get_my_answer (hides correctness until reveal).
drop policy if exists answers_select on public.answers;
create policy answers_select on public.answers for select to authenticated
  using (public.is_host(quiz_id));

-- ───────── RPCs ─────────
create or replace function public.server_time() returns timestamptz
language sql stable as $$ select now() $$;

create or replace function public.get_quiz_public(p_code text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', id, 'title', title, 'description', description, 'status', status,
    'classes', coalesce((settings ->> 'classes')::boolean, false),
    'cards', coalesce((settings ->> 'cards')::boolean, true),
    'enabled_classes', settings -> 'enabled_classes',
    'hide_card_classes', coalesce((settings ->> 'hide_card_classes')::boolean, false)
  )
  from quizzes where join_code = upper(trim(p_code))
$$;

-- ───────── Cards ─────────
create or replace function public.add_card(p_cards jsonb, p_kind text) returns jsonb
language sql immutable as $$
  select jsonb_set(p_cards, array[p_kind], to_jsonb(coalesce((p_cards ->> p_kind)::int, 0) + 1), true)
$$;

-- 40% hostile, 45% self cards, 15% passive immunity.
-- Automatically filters out cards that cannot be used in the quiz (visuals off, no choice Qs, no 3+ single Qs).
create or replace function public.random_card(p_quiz uuid default null) returns text
language plpgsql volatile as $$
declare
  r double precision := random();
  visuals_on boolean := true;
  has_choice boolean := true;
  has_doppel boolean := true;
  q_total int := 0;
  hostile text[];
  selfc text[];
  passive text[];
begin
  if p_quiz is not null then
    select coalesce((settings ->> 'visual_effects')::boolean, true) into visuals_on from quizzes where id = p_quiz;
    select count(*) into q_total from questions where quiz_id = p_quiz;
    if q_total > 0 then
      select exists (select 1 from questions where quiz_id = p_quiz and type in ('single', 'multiple', 'true_false')) into has_choice;
      select exists (select 1 from questions where quiz_id = p_quiz and type = 'single' and jsonb_array_length(options) >= 3) into has_doppel;
    end if;
  end if;

  hostile := array['metaller','hatii','kraken','boa','skeleton','gtb','dracula'];
  if has_choice then hostile := hostile || array['dragonoid']; end if;
  if visuals_on then
    hostile := hostile || array['savage','familiar','plankton'];
    if has_choice then hostile := hostile || array['requiem']; end if;
  end if;

  -- Angeling, Phreeoni, Maya, and Revived Bloody Knight are rare (1x weight); other self cards have 2x weight.
  selfc := array[
    'atroce','atroce','ghostring','ghostring','osiris','osiris','timekeeper','timekeeper','yoyo','yoyo',
    'angeling','phreeoni','maya','bloodyknight'
  ];
  if has_doppel then selfc := selfc || array['doppel','doppel']; end if;

  -- Tao Gunka is a rare universal shield (1x weight); family shields have 2x weight.
  passive := array['maarduk','maarduk','hardexp','hardexp','taogunka'];
  if visuals_on then passive := passive || array['giearth','giearth']; end if;

  if r < 0.40 then return hostile[1 + floor(random() * array_length(hostile, 1))::int];
  elsif r < 0.85 then return selfc[1 + floor(random() * array_length(selfc, 1))::int];
  else return passive[1 + floor(random() * array_length(passive, 1))::int];
  end if;
end $$;

-- Deals up to p_n cards, respecting a soft hand cap of 6 cards total.
create or replace function public.deal_hand(p_player uuid, p_n int) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_quiz uuid;
  cur_total int := 0;
  to_deal int;
begin
  insert into player_hands (player_id) values (p_player) on conflict do nothing;
  select quiz_id into v_quiz from players where id = p_player;
  select coalesce(sum(v::int), 0) into cur_total
    from player_hands, jsonb_each_text(cards) as e(k, v)
    where player_id = p_player;
  to_deal := least(p_n, greatest(0, 6 - cur_total));
  for i in 1..to_deal loop
    update player_hands set cards = public.add_card(cards, public.random_card(v_quiz)) where player_id = p_player;
  end loop;
end $$;

-- Internal helper: validates p_class against all 8 RO classes and quiz enabled_classes/hide_card_classes.
create or replace function public.resolve_class(p_settings jsonb, p_class text) returns text
language plpgsql immutable as $$
declare
  all_cls text[] := array['knight', 'wizard', 'priest', 'assassin', 'merchant', 'hunter', 'crusader', 'bard'];
  card_cls text[] := array['wizard', 'priest', 'merchant', 'crusader'];
  cards_on boolean := coalesce((p_settings ->> 'cards')::boolean, true);
  hide_card boolean := not cards_on and coalesce((p_settings ->> 'hide_card_classes')::boolean, false);
  enabled text[];
  c text;
begin
  if jsonb_typeof(p_settings -> 'enabled_classes') = 'array' and jsonb_array_length(p_settings -> 'enabled_classes') > 0 then
    select array_agg(x) into enabled
      from jsonb_array_elements_text(p_settings -> 'enabled_classes') x
      where x = any(all_cls) and not (hide_card and x = any(card_cls));
  end if;
  if enabled is null or cardinality(enabled) = 0 then
    select array_agg(x) into enabled from unnest(all_cls) x where not (hide_card and x = any(card_cls));
  end if;
  if p_class is not null and p_class = any(enabled) then
    return p_class;
  end if;
  c := enabled[1];
  return coalesce(c, 'knight');
end $$;

-- Internal helper: deals initial hand honoring Wizard (+1 card) and Solo Crusader (+1 guaranteed passive shield).
create or replace function public.deal_starting_hand(p_player uuid, p_quiz uuid, p_class text, p_late boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  qz quizzes;
  base_n int := case when p_late then 4 else 3 end;
  team_mode boolean;
  vis_on boolean;
  shield_pool text[];
  shield_pick text;
begin
  select * into qz from quizzes where id = p_quiz;
  if not found or not coalesce((qz.settings ->> 'cards')::boolean, true) then return; end if;
  team_mode := coalesce((qz.settings ->> 'team_mode')::boolean, false);
  vis_on := coalesce((qz.settings ->> 'visual_effects')::boolean, true);
  insert into player_hands (player_id, cards) values (p_player, '{}') on conflict (player_id) do nothing;
  if p_class = 'wizard' then
    perform public.deal_hand(p_player, base_n + 1);
  elsif p_class = 'crusader' and not team_mode then
    shield_pool := case when vis_on then array['maarduk', 'giearth', 'hardexp'] else array['maarduk', 'hardexp'] end;
    shield_pick := shield_pool[1 + floor(random() * array_length(shield_pool, 1))::int];
    update player_hands set cards = public.add_card(cards, shield_pick) where player_id = p_player;
    perform public.deal_hand(p_player, base_n - 1);
  else
    perform public.deal_hand(p_player, base_n);
  end if;
end $$;

drop function if exists public.join_quiz(text, text);
create or replace function public.join_quiz(p_code text, p_name text, p_class text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  qz quizzes; pl players; teams int; t int;
  v_class text := null;
  v_team_mode boolean;
  v_shield boolean := false;
  nm text := trim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into qz from quizzes where join_code = upper(trim(p_code));
  if not found then raise exception 'quiz_not_found'; end if;

  -- Same device re-joining gets its existing seat back (no duplicate).
  select * into pl from players where quiz_id = qz.id and user_id = auth.uid();
  if found then return to_jsonb(pl); end if;

  if qz.status = 'draft' then raise exception 'not_open'; end if;
  if qz.status = 'finished' then raise exception 'finished'; end if;
  if qz.status = 'live' and not coalesce((qz.settings ->> 'allow_late_join')::boolean, true) then
    raise exception 'already_started';
  end if;
  if char_length(nm) < 1 or char_length(nm) > 20 then raise exception 'invalid_name'; end if;
  if exists (select 1 from bans where quiz_id = qz.id and (user_id = auth.uid() or name_lower = lower(nm))) then
    raise exception 'banned';
  end if;

  v_team_mode := coalesce((qz.settings ->> 'team_mode')::boolean, false);

  -- Optional RO Job Classes (all 8 classes, respecting enabled_classes & hide_card_classes).
  if coalesce((qz.settings ->> 'classes')::boolean, false) then
    v_class := public.resolve_class(qz.settings, p_class);
    v_shield := coalesce((v_class = 'priest') or (v_class = 'crusader' and v_team_mode), false);
  end if;

  -- Team mode: auto-balance into the smallest team.
  if v_team_mode then
    teams := greatest(2, least(6, coalesce((qz.settings ->> 'team_count')::int, 2)));
    select g.n into t from generate_series(0, teams - 1) as g(n)
      left join players p on p.quiz_id = qz.id and p.team = g.n
      group by g.n order by count(p.id), random() limit 1;
  end if;

  begin
    insert into players (quiz_id, user_id, name, team, job_class, class_shield)
      values (qz.id, auth.uid(), nm, t, v_class, v_shield) returning * into pl;
  exception when unique_violation then
    raise exception 'name_taken';
  end;
  insert into player_secrets (player_id, pin) values (pl.id, public.gen_pin());
  perform public.deal_starting_hand(pl.id, qz.id, v_class, qz.status = 'live');
  return to_jsonb(pl);
end $$;

-- Players can switch their Job Class while waiting in the lobby before the game starts.
create or replace function public.set_my_class(p_quiz uuid, p_class text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  qz quizzes; pl players;
  v_class text;
  v_team_mode boolean;
  v_shield boolean;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into qz from quizzes where id = p_quiz;
  if not found or qz.status <> 'lobby' then raise exception 'already_started'; end if;
  if not coalesce((qz.settings ->> 'classes')::boolean, false) then raise exception 'forbidden'; end if;
  select * into pl from players where quiz_id = p_quiz and user_id = auth.uid() for update;
  if not found then raise exception 'not_joined'; end if;

  v_team_mode := coalesce((qz.settings ->> 'team_mode')::boolean, false);
  v_class := public.resolve_class(qz.settings, p_class);
  v_shield := coalesce((v_class = 'priest') or (v_class = 'crusader' and v_team_mode), false);

  update players set job_class = v_class, class_shield = v_shield where id = pl.id returning * into pl;
  if coalesce((qz.settings ->> 'cards')::boolean, true) then
    update player_hands set cards = '{}'::jsonb where player_id = pl.id;
    perform public.deal_starting_hand(pl.id, qz.id, v_class, false);
  end if;
  return to_jsonb(pl);
end $$;

create or replace function public.get_my_pin(p_quiz uuid) returns text
language sql stable security definer set search_path = public as $$
  select s.pin from player_secrets s join players p on p.id = s.player_id
  where p.quiz_id = p_quiz and p.user_id = auth.uid()
$$;

-- Take over an existing seat from another device using name + PIN. Failures return
-- {error} rather than raising so the attempt counter is not rolled back.
create or replace function public.rejoin_quiz(p_code text, p_name text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  qz quizzes; pl players; sec player_secrets;
  nm text := trim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into qz from quizzes where join_code = upper(trim(p_code));
  if not found then raise exception 'quiz_not_found'; end if;
  if exists (select 1 from bans where quiz_id = qz.id and user_id = auth.uid()) then
    raise exception 'banned';
  end if;
  if exists (select 1 from players where quiz_id = qz.id and user_id = auth.uid()) then
    raise exception 'already_joined';
  end if;
  select * into pl from players where quiz_id = qz.id and lower(name) = lower(nm);
  if not found then return jsonb_build_object('error', 'rejoin_failed'); end if;
  select * into sec from player_secrets where player_id = pl.id;
  if sec.attempts >= 5 then return jsonb_build_object('error', 'pin_locked'); end if;
  if upper(trim(coalesce(p_pin, ''))) <> sec.pin then
    update player_secrets set attempts = attempts + 1 where player_id = pl.id;
    return jsonb_build_object('error', 'rejoin_failed');
  end if;
  update player_secrets set attempts = 0 where player_id = pl.id;
  update answers set user_id = auth.uid() where player_id = pl.id;
  update players set user_id = auth.uid() where id = pl.id returning * into pl;
  return to_jsonb(pl);
end $$;

create or replace function public.kick_player(p_quiz uuid, p_player uuid, p_ban boolean) returns void
language plpgsql security definer set search_path = public as $$
declare pl players;
begin
  if not public.is_host(p_quiz) then raise exception 'forbidden'; end if;
  select * into pl from players where id = p_player and quiz_id = p_quiz;
  if not found then return; end if;
  if p_ban then
    insert into bans (quiz_id, user_id, name_lower) values (p_quiz, pl.user_id, lower(pl.name));
  end if;
  delete from players where id = p_player;
end $$;

create or replace function public.unban_player(p_quiz uuid, p_ban uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_host(p_quiz) then raise exception 'forbidden'; end if;
  delete from bans where id = p_ban and quiz_id = p_quiz;
end $$;

create or replace function public.set_player_team(p_quiz uuid, p_player uuid, p_team int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_host(p_quiz) then raise exception 'forbidden'; end if;
  if p_team is null or p_team < 0 or p_team > 5 then raise exception 'invalid_target'; end if;
  update players set team = p_team where id = p_player and quiz_id = p_quiz;
end $$;

create or replace function public.broadcast_announcement(p_quiz uuid, p_message text) returns void
language plpgsql security definer set search_path = public as $$
declare msg text := left(trim(coalesce(p_message, '')), 160);
begin
  if not public.is_host(p_quiz) then raise exception 'forbidden'; end if;
  if msg = '' then
    update quizzes set announcement = null where id = p_quiz;
  else
    update quizzes set announcement = jsonb_build_object('text', msg, 'at', now()) where id = p_quiz;
  end if;
end $$;

-- Host score override: mark a revealed answer correct (e.g. accepted typo) or revert it to wrong.
create or replace function public.override_answer(p_quiz uuid, p_answer uuid, p_correct boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  qz quizzes; a answers; q questions; pl players;
  elapsed numeric; q_pts numeric; speed numeric; base_pts int := 0; pts int := 0;
  mult numeric := 1; fx record; delta int := 0;
begin
  if not public.is_host(p_quiz) then raise exception 'forbidden'; end if;
  select * into qz from quizzes where id = p_quiz;
  select * into a from answers where id = p_answer and quiz_id = p_quiz for update;
  if not found or a.skipped then raise exception 'not_accepting'; end if;
  select * into q from questions where id = a.question_id;
  select * into pl from players where id = a.player_id for update;
  if not (qz.status = 'finished' or q.idx < qz.current_index or (q.idx = qz.current_index and qz.phase = 'reveal')) then
    raise exception 'too_early';
  end if;

  if p_correct and not a.is_correct then
    elapsed := greatest(0, coalesce(a.elapsed_ms, 0)::numeric / 1000.0);
    q_pts := q.points * case
      when coalesce((qz.settings ->> 'finale_double')::boolean, false)
           and qz.question_count > 1 and q.idx = qz.question_count - 1 then 2
      else 1 end;
    if exists (select 1 from card_effects where question_id = q.id and source_player_id = pl.id
               and status in ('endure', 'class_encore') and not blocked) then
      speed := 1;
    else
      speed := 1 - 0.5 * least(greatest(elapsed - (case when pl.job_class = 'bard' then 4 else 2 end), 0)
                               / greatest(q.time_limit - (case when pl.job_class = 'bard' then 4 else 2 end), 1), 1);
    end if;
    base_pts := round(q_pts * speed);
    for fx in select status, created_at, data from card_effects
      where question_id = q.id and not blocked
        and ((target_player_id = pl.id and status in ('wound', 'poison'))
             or (source_player_id = pl.id and status in ('boost', 'double', 'ghost', 'gamble', 'class_boost')))
    loop
      if fx.status = 'wound' then mult := mult * 0.65;
      elsif fx.status = 'poison' then mult := mult * (1 - 0.5 * least(1, greatest(0, extract(epoch from (a.created_at - fx.created_at))) / 6));
      elsif fx.status = 'double' then mult := mult * 2;
      elsif fx.status = 'gamble' then mult := mult * 2.5;
      elsif fx.status = 'ghost' then mult := mult * 1.2;
      elsif fx.status = 'class_boost' then mult := mult * coalesce((fx.data ->> 'mult')::numeric, 1.2);
      else mult := mult * 1.5;
      end if;
    end loop;
    if pl.job_class = 'assassin' and elapsed <= 5 then mult := mult * 1.15; end if;
    if pl.job_class = 'hunter' and q.type in ('pin', 'ordering', 'matching') then mult := mult * 1.25; end if;
    pts := round(base_pts * mult);
    delta := pts - a.points;
    update answers set is_correct = true, base_points = base_pts, points = pts where id = a.id;
    update players set score = greatest(0, score + delta) where id = pl.id;
  elsif not p_correct and a.is_correct then
    delta := -(a.points + a.bonus);
    update answers set is_correct = false, base_points = 0, points = 0, bonus = 0 where id = a.id;
    update players set score = greatest(0, score + delta) where id = pl.id;
  end if;

  return jsonb_build_object('points', pts, 'delta', delta);
end $$;

create or replace function public.submit_answer(p_quiz uuid, p_answer jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  qz quizzes; pl players; q questions; k jsonb;
  elapsed numeric; ok boolean := false; ratio numeric := 0; base_pts int := 0; pts int := 0;
  sel text[]; cor text[]; txt text; n numeric; dx numeric; dy numeric;
  right_cnt int; wrong_cnt int; total_cnt int;
  lim numeric; slow_lim numeric; q_pts numeric; speed numeric; grace numeric;
  hotj jsonb; mult numeric := 1; fx record;
  procs text[] := '{}';
  v_proc text := null;
  cards_on boolean;
  assn_win numeric;
  my_rk int; tot_p int; top_sc int;
begin
  select * into qz from quizzes where id = p_quiz;
  if not found or qz.status <> 'live' or qz.phase <> 'question' then raise exception 'not_accepting'; end if;
  if qz.paused_at is not null then raise exception 'paused'; end if;
  cards_on := coalesce((qz.settings ->> 'cards')::boolean, true);
  select * into pl from players where quiz_id = p_quiz and user_id = auth.uid();
  if not found then raise exception 'not_joined'; end if;
  select * into q from questions where quiz_id = p_quiz and idx = qz.current_index;
  if not found then raise exception 'not_accepting'; end if;
  elapsed := greatest(0, extract(epoch from (now() - qz.question_started_at)));
  lim := q.time_limit;
  select (data ->> 'limit')::numeric into slow_lim from card_effects
    where question_id = q.id and target_player_id = pl.id and status = 'slow' and not blocked
    limit 1;
  if slow_lim is not null then
    lim := slow_lim;
  elsif exists (select 1 from card_effects where question_id = q.id and target_player_id = pl.id
             and status = 'slow' and not blocked) then
    lim := lim * 0.7;
  end if;
  if elapsed > lim + 1 then raise exception 'time_up'; end if;
  if exists (select 1 from card_effects where question_id = q.id and target_player_id = pl.id and not blocked
             and status in ('silence', 'freeze') and expires_at > now()) then
    raise exception 'locked';
  end if;
  select data -> 'hot' into hotj from card_effects
    where question_id = q.id and target_player_id = pl.id and status = 'burn' and not blocked and expires_at > now();
  if hotj is not null and (p_answer -> 'selected') ?| array(select jsonb_array_elements_text(hotj)) then
    raise exception 'too_hot';
  end if;
  select key into k from question_keys where question_id = q.id;

  if q.type in ('single', 'multiple', 'true_false') then
    select coalesce(array_agg(distinct x order by x), '{}') into sel
      from jsonb_array_elements_text(coalesce(p_answer -> 'selected', '[]'::jsonb)) x;
    select coalesce(array_agg(distinct x order by x), '{}') into cor
      from jsonb_array_elements_text(coalesce(k -> 'correct', '[]'::jsonb)) x;
    ok := cardinality(sel) > 0 and sel = cor;
    if q.type = 'multiple' then
      total_cnt := cardinality(cor);
      if ok then
        ratio := 1;
      elsif total_cnt > 0 and cardinality(sel) > 0 then
        select count(*) into right_cnt from unnest(sel) s where s = any(cor);
        select count(*) into wrong_cnt from unnest(sel) s where not (s = any(cor));
        ratio := greatest(0, (right_cnt - wrong_cnt)::numeric / total_cnt);
      end if;
    else
      ratio := case when ok then 1 else 0 end;
    end if;
  elsif q.type = 'text' then
    txt := trim(coalesce(p_answer ->> 'text', ''));
    ok := txt <> '' and exists (
      select 1 from jsonb_array_elements_text(coalesce(k -> 'accepted', '[]'::jsonb)) a
      where case when coalesce((k ->> 'case_sensitive')::boolean, false)
                 then trim(a) = txt else lower(trim(a)) = lower(txt) end);
    ratio := case when ok then 1 else 0 end;
  elsif q.type = 'number' then
    begin
      n := (p_answer ->> 'number')::numeric;
    exception when invalid_text_representation or numeric_value_out_of_range then
      raise exception 'invalid_answer';
    end;
    if n is null then raise exception 'invalid_answer'; end if;
    ok := abs(n - (k ->> 'value')::numeric) <= coalesce((k ->> 'tolerance')::numeric, 0);
    ratio := case when ok then 1 else 0 end;
  elsif q.type = 'ordering' then
    ok := (p_answer -> 'order') = (k -> 'order');
    if ok then
      ratio := 1;
    elsif jsonb_typeof(p_answer -> 'order') = 'array' then
      select count(*) into total_cnt from jsonb_array_elements_text(coalesce(k -> 'order', '[]'::jsonb));
      if total_cnt > 0 then
        select count(*) into right_cnt
          from jsonb_array_elements_text(k -> 'order') with ordinality as ko(val, ord)
          join jsonb_array_elements_text(p_answer -> 'order') with ordinality as po(val, ord)
            on po.ord = ko.ord and po.val = ko.val;
        ratio := right_cnt::numeric / total_cnt;
      end if;
    end if;
  elsif q.type = 'matching' then
    ok := (p_answer -> 'pairs') = (k -> 'pairs');
    if ok then
      ratio := 1;
    elsif jsonb_typeof(p_answer -> 'pairs') = 'object' then
      select count(*) into total_cnt from jsonb_each_text(coalesce(k -> 'pairs', '{}'::jsonb));
      if total_cnt > 0 then
        select count(*) into right_cnt
          from jsonb_each_text(k -> 'pairs') as kp(lk, rv)
          where (p_answer -> 'pairs' ->> kp.lk) = kp.rv;
        ratio := right_cnt::numeric / total_cnt;
      end if;
    end if;
  elsif q.type = 'pin' then
    begin
      dx := (p_answer ->> 'x')::numeric - (k ->> 'x')::numeric;
      dy := ((p_answer ->> 'y')::numeric - (k ->> 'y')::numeric) / greatest(coalesce((k ->> 'aspect')::numeric, 1), 0.1);
    exception when invalid_text_representation or numeric_value_out_of_range then
      raise exception 'invalid_answer';
    end;
    if dx is null or dy is null then raise exception 'invalid_answer'; end if;
    ok := sqrt(dx * dx + dy * dy) <= (k ->> 'radius')::numeric;
    ratio := case when ok then 1 else 0 end;
  end if;
  ok := coalesce(ok, false);
  ratio := greatest(0, least(1, coalesce(ratio, 0)));

  -- Compute finale-adjusted question max points once (used for normal scoring and Yoyo consolation).
  q_pts := q.points * case
    when coalesce((qz.settings ->> 'finale_double')::boolean, false)
         and qz.question_count > 1 and q.idx = qz.question_count - 1 then 2
    else 1 end;

  if ratio > 0 then
    -- 2-second reading grace period (4s for Bard's Bragi's Poem); Time Keeper & Bard Encore lock speed at 100%.
    grace := case when pl.job_class = 'bard' then 4 else 2 end;
    if exists (select 1 from card_effects where question_id = q.id and source_player_id = pl.id
               and status = 'class_encore' and not blocked) then
      speed := 1;
      procs := array_append(procs, '🎵 Encore (100% Speed)');
    elsif exists (select 1 from card_effects where question_id = q.id and source_player_id = pl.id
                  and status = 'endure' and not blocked) then
      speed := 1;
    else
      speed := 1 - 0.5 * least(greatest(elapsed - grace, 0) / greatest(q.time_limit - grace, 1), 1);
      if pl.job_class = 'bard' and elapsed > 2 and elapsed <= 4 then
        procs := array_append(procs, '🎵 Bragi''s Poem (4s Grace)');
      end if;
    end if;
    base_pts := round(q_pts * ratio * speed);
    for fx in select status, created_at, data from card_effects
      where question_id = q.id and not blocked
        and ((target_player_id = pl.id and status in ('wound', 'poison'))
             or (source_player_id = pl.id and status in ('boost', 'double', 'ghost', 'gamble', 'class_boost')))
    loop
      if fx.status = 'wound' then mult := mult * 0.65;
      elsif fx.status = 'poison' then mult := mult * (1 - 0.5 * least(1, greatest(0, extract(epoch from (now() - fx.created_at))) / 6));
      elsif fx.status = 'double' then mult := mult * 2;
      elsif fx.status = 'gamble' then
        if ok then mult := mult * 2.5; end if;
      elsif fx.status = 'ghost' then mult := mult * 1.2;
      elsif fx.status = 'class_boost' then
        mult := mult * coalesce((fx.data ->> 'mult')::numeric, 1.2);
        procs := array_append(procs, coalesce(fx.data ->> 'label', '✨ Class Ultimate'));
      else mult := mult * 1.5;
      end if;
    end loop;
    -- Assassin perk: +15% if answered within 5s (8s with Sonic Rush non-card ultimate).
    if pl.job_class = 'assassin' then
      assn_win := case when exists (select 1 from card_effects where question_id = q.id and source_player_id = pl.id
                                    and status = 'class_fast8' and not blocked) then 8 else 5 end;
      if elapsed <= assn_win then
        mult := mult * 1.15;
        procs := array_append(procs, case when assn_win > 5 then '🗡️ Sonic Rush (+15%)' else '🗡️ Sonic Blow (+15%)' end);
      end if;
    end if;
    -- Hunter perk: +25% on Precision questions (pin, ordering, matching).
    if pl.job_class = 'hunter' and q.type in ('pin', 'ordering', 'matching') then
      mult := mult * 1.25;
      procs := array_append(procs, '🏹 Double Strafe (+25%)');
    end if;
    -- Merchant perk: +10% Overcharge comeback bonus when ranked in the bottom half of the room.
    if pl.job_class = 'merchant' then
      select rk, total into my_rk, tot_p from (
        select id, row_number() over (order by score desc, joined_at asc) as rk, count(*) over () as total
        from players where quiz_id = p_quiz
      ) r where r.id = pl.id;
      if tot_p >= 2 and my_rk * 2 > tot_p then
        mult := mult * 1.10;
        procs := array_append(procs, '💰 Overcharge (+10%)');
      end if;
    end if;
    -- Non-card trivia fallbacks for Wizard & Crusader when Monster Cards are turned off.
    if not cards_on then
      if pl.job_class = 'wizard' and q.type in ('single', 'multiple', 'true_false') then
        mult := mult * 1.10;
        procs := array_append(procs, '🔮 Wisdom (+10%)');
      elsif pl.job_class = 'crusader' then
        select coalesce(max(score), 0) into top_sc from players where quiz_id = p_quiz;
        if pl.score < top_sc then
          mult := mult * 1.15;
          procs := array_append(procs, '🛡️ Faith (+15%)');
        end if;
      end if;
    end if;
    pts := round(base_pts * mult);
  elsif exists (select 1 from card_effects where question_id = q.id and source_player_id = pl.id
                and status = 'dodge' and not blocked) then
    -- Yoyo (Lucky Dodge): 25% consolation points and protects streak when wrong.
    pts := round(q_pts * 0.25);
  end if;

  if cardinality(procs) > 0 then
    v_proc := array_to_string(procs, ' · ');
  end if;

  if q.type in ('single', 'multiple', 'true_false') then
    -- Choice answers can be changed until time is up; the latest pick (and its time) counts.
    insert into answers (quiz_id, question_id, player_id, user_id, answer, is_correct, base_points, points, elapsed_ms, class_proc)
    values (p_quiz, q.id, pl.id, auth.uid(), p_answer, ok, base_pts, pts, (elapsed * 1000)::int, v_proc)
    on conflict (question_id, player_id) do update
      set answer = excluded.answer, is_correct = excluded.is_correct, base_points = excluded.base_points,
          points = excluded.points, elapsed_ms = excluded.elapsed_ms, class_proc = excluded.class_proc, created_at = now()
      where not answers.skipped;
    if not found then raise exception 'already_answered'; end if;
  else
    begin
      insert into answers (quiz_id, question_id, player_id, user_id, answer, is_correct, base_points, points, elapsed_ms, class_proc)
      values (p_quiz, q.id, pl.id, auth.uid(), p_answer, ok, base_pts, pts, (elapsed * 1000)::int, v_proc);
    exception when unique_violation then
      raise exception 'already_answered';
    end;
  end if;
  -- Score is applied (and the verdict revealed) only when the host's reveal runs after the timer.
  return jsonb_build_object('submitted', true);
end $$;

create or replace function public.play_card(p_quiz uuid, p_kind text, p_target uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  qz quizzes; pl players; tg players; q questions; elapsed numeric;
  st text; secs double precision; self_card boolean := false; imm text;
  have int; hot jsonb := '[]'::jsonb; hidden jsonb := '[]'::jsonb; hotkey jsonb; exp timestamptz; is_blocked boolean := false;
  v_constraint text; fx_data jsonb;
  reflected boolean := false; reflect_id uuid; reflect_by text; reflect_from uuid;
  stolen_card text; victim_id uuid; thief_id uuid;
  blocked_by text := null; guardian_id uuid := null; guardian_name text := null;
begin
  select * into qz from quizzes where id = p_quiz;
  if not found or qz.status <> 'live' or qz.phase <> 'question' then raise exception 'not_accepting'; end if;
  if qz.paused_at is not null then raise exception 'paused'; end if;
  if not coalesce((qz.settings ->> 'cards')::boolean, true) then raise exception 'cards_off'; end if;
  select * into pl from players where quiz_id = p_quiz and user_id = auth.uid();
  if not found then raise exception 'not_joined'; end if;
  select * into q from questions where quiz_id = p_quiz and idx = qz.current_index;
  elapsed := greatest(0, extract(epoch from (now() - qz.question_started_at)));
  if elapsed > q.time_limit then raise exception 'time_up'; end if;

  case p_kind
    when 'metaller' then st := 'silence'; secs := 4;
    when 'hatii' then st := 'freeze'; secs := 7;
    when 'dragonoid' then st := 'burn'; secs := 5;
    when 'savage' then st := 'stun'; secs := 4;
    when 'requiem' then st := 'confusion'; secs := 4;
    when 'familiar' then st := 'darkness'; secs := 3;
    when 'plankton' then st := 'blur'; secs := 4;
    when 'kraken' then st := 'wound';
    when 'boa' then st := 'poison';
    when 'skeleton' then st := 'slow';
    when 'gtb' then st := 'snatch';
    when 'dracula' then st := 'siphon';
    when 'atroce' then st := 'boost'; self_card := true;
    when 'ghostring' then st := 'ghost'; self_card := true;
    when 'angeling' then st := 'immune'; self_card := true;
    when 'phreeoni' then st := 'double'; self_card := true;
    when 'osiris' then st := 'skip'; self_card := true;
    when 'doppel' then st := 'fifty'; self_card := true;
    when 'maya' then st := 'reflect'; self_card := true;
    when 'bloodyknight' then st := 'gamble'; self_card := true;
    when 'timekeeper' then st := 'endure'; self_card := true;
    when 'yoyo' then st := 'dodge'; self_card := true;
    when 'maarduk', 'giearth', 'hardexp', 'taogunka' then raise exception 'passive_card';
    else raise exception 'unknown_action';
  end case;

  if st in ('stun', 'confusion', 'darkness', 'blur')
     and not coalesce((qz.settings ->> 'visual_effects')::boolean, true) then
    raise exception 'card_unavailable';
  end if;
  if p_kind in ('dragonoid', 'requiem') and q.type not in ('single', 'multiple', 'true_false') then
    raise exception 'card_unavailable';
  end if;
  if p_kind = 'doppel' and (q.type <> 'single' or jsonb_array_length(q.options) < 3) then
    raise exception 'card_unavailable';
  end if;

  if self_card then
    tg := pl;
    perform 1 from player_hands where player_id = pl.id for update;
  else
    if p_target is null or p_target = pl.id then raise exception 'invalid_target'; end if;
    select * into tg from players where id = p_target and quiz_id = p_quiz;
    if not found then raise exception 'invalid_target'; end if;
    -- Lock hands in deterministic order so concurrent attacks can't double-spend a passive shield or deadlock.
    perform 1 from player_hands where player_id in (pl.id, tg.id) order by player_id for update;
  end if;

  select coalesce((cards ->> p_kind)::int, 0) into have from player_hands where player_id = pl.id;
  if coalesce(have, 0) <= 0 then raise exception 'no_card'; end if;
  if exists (select 1 from card_effects where question_id = q.id and source_player_id = pl.id and kind not like 'class_%') then
    raise exception 'already_used';
  end if;

  if self_card then
    -- Self cards change how this question is answered or scored, so they must come before answering.
    if exists (select 1 from answers where question_id = q.id and player_id = pl.id) then
      raise exception 'already_answered';
    end if;
    if p_kind = 'angeling' then
      -- Cleanse anything already cast on me this question.
      update card_effects set blocked = true
        where question_id = q.id and target_player_id = pl.id and source_player_id <> pl.id and not blocked;
    elsif p_kind = 'doppel' then
      select k.key into hotkey from question_keys k where k.question_id = q.id;
      select coalesce(jsonb_agg(s.o ->> 'id'), '[]'::jsonb) into hidden from (
        select o from jsonb_array_elements(q.options) as o
        where not ((hotkey -> 'correct') @> to_jsonb(o ->> 'id'))
        order by random()
        limit (case when jsonb_array_length(q.options) >= 4 then 2 else 1 end)) s;
    elsif p_kind = 'osiris' then
      insert into answers (quiz_id, question_id, player_id, user_id, answer, is_correct, points, elapsed_ms, skipped)
      values (p_quiz, q.id, pl.id, auth.uid(), '{"skipped":true}'::jsonb, false, 0, greatest(0, (elapsed * 1000)::int), true);
    end if;
  else
    if coalesce((qz.settings ->> 'team_mode')::boolean, false) and pl.team is not null and tg.team = pl.team then
      raise exception 'cannot_target_teammate';
    end if;
    -- Locked-in answers (non-choice or skipped) can't be targeted; editable choice answers stay targetable to prevent instant-click immunity.
    if exists (
      select 1 from answers
      where question_id = q.id and player_id = tg.id
        and (skipped or q.type not in ('single', 'multiple', 'true_false'))
    ) then
      raise exception 'target_answered';
    end if;
    if exists (select 1 from card_effects where question_id = q.id and target_player_id = tg.id and status in ('ghost', 'class_cloak')) then
      raise exception 'untargetable';
    end if;
    if exists (select 1 from card_effects where question_id = q.id and target_player_id = tg.id
               and source_player_id <> target_player_id and not blocked) then
      raise exception 'already_afflicted';
    end if;
    -- Golden Thief Bug (snatch) requires the target to hold at least 1 card.
    if st = 'snatch' and coalesce((
      select sum(v::int) from player_hands, jsonb_each_text(cards) as e(k, v)
      where player_id = tg.id and v::int > 0
    ), 0) <= 0 then
      raise exception 'target_empty_hand';
    end if;
    -- Each immunity covers a whole family of effects; Tao Gunka blocks any family.
    imm := case when st in ('silence', 'freeze', 'burn') then 'maarduk'
                when st in ('stun', 'confusion', 'darkness', 'blur') then 'giearth'
                when st in ('wound', 'poison', 'slow', 'snatch', 'siphon') then 'hardexp' end;
    -- Check Maya (Magic Reflect) first: bounces the hostile card straight back onto the attacker!
    select id into reflect_id from card_effects
      where question_id = q.id and target_player_id = tg.id and status = 'reflect' and not blocked
        and not coalesce((data ->> 'used')::boolean, false)
      limit 1;
    if reflect_id is not null then
      update card_effects set data = data || '{"used":true}'::jsonb where id = reflect_id;
      reflected := true;
      reflect_by := tg.name;
      reflect_from := tg.id;
      tg := pl;
    elsif exists (select 1 from card_effects where question_id = q.id and target_player_id = tg.id and status = 'immune') then
      is_blocked := true;
    elsif tg.class_shield then
      -- Priest (Kyrie Eleison) or Crusader (Guard): auto-blocks the next hostile card aimed at them.
      update players set class_shield = false where id = tg.id;
      is_blocked := true;
      blocked_by := case when tg.job_class = 'crusader' then 'guard' else 'kyrie' end;
    elsif coalesce((qz.settings ->> 'team_mode')::boolean, false) and tg.team is not null then
      -- Crusader Team Devotion: intercepts the 1st hostile card aimed at any teammate!
      select id, name into guardian_id, guardian_name from players
        where quiz_id = p_quiz and team = tg.team and id <> tg.id and job_class = 'crusader' and class_shield
        order by joined_at asc limit 1 for update;
      if guardian_id is not null then
        update players set class_shield = false where id = guardian_id;
        is_blocked := true;
        blocked_by := 'devotion';
      elsif imm is not null and coalesce((select (cards ->> imm)::int from player_hands where player_id = tg.id), 0) > 0 then
        update player_hands set cards = jsonb_set(cards, array[imm], to_jsonb((cards ->> imm)::int - 1))
          where player_id = tg.id;
        is_blocked := true;
      elsif coalesce((select (cards ->> 'taogunka')::int from player_hands where player_id = tg.id), 0) > 0 then
        update player_hands set cards = jsonb_set(cards, array['taogunka'], to_jsonb((cards ->> 'taogunka')::int - 1))
          where player_id = tg.id;
        is_blocked := true;
      end if;
    elsif imm is not null and coalesce((select (cards ->> imm)::int from player_hands where player_id = tg.id), 0) > 0 then
      update player_hands set cards = jsonb_set(cards, array[imm], to_jsonb((cards ->> imm)::int - 1))
        where player_id = tg.id;
      is_blocked := true;
    elsif coalesce((select (cards ->> 'taogunka')::int from player_hands where player_id = tg.id), 0) > 0 then
      -- Tao Gunka universal passive shield blocks any hostile card family.
      update player_hands set cards = jsonb_set(cards, array['taogunka'], to_jsonb((cards ->> 'taogunka')::int - 1))
        where player_id = tg.id;
      is_blocked := true;
    end if;
  end if;

  if secs is not null and not is_blocked then exp := now() + make_interval(secs => secs); end if;
  if st = 'burn' and not is_blocked then
    select coalesce(jsonb_agg(s.o ->> 'id'), '[]'::jsonb) into hot from (
      select o from jsonb_array_elements(q.options) as o order by random()
      limit least(2, jsonb_array_length(q.options) - 1)) s;
  end if;

  fx_data := jsonb_build_object('hot', hot, 'hidden', hidden);
  if reflected then
    fx_data := fx_data || jsonb_build_object('reflected_by', reflect_by, 'reflected_from', reflect_from);
  end if;
  if blocked_by is not null then
    fx_data := fx_data || jsonb_build_object('blocked_by', blocked_by, 'guardian', guardian_name);
  end if;
  if st = 'slow' and not is_blocked then
    -- Always leave at least 4 seconds to react so late-cast Slow can't unfairly instant-kill.
    fx_data := fx_data || jsonb_build_object(
      'limit', round(greatest(q.time_limit * 0.7, least(q.time_limit::numeric, elapsed + 4)), 2)
    );
  end if;

  -- Spend the caster's card first so a reflected Golden Thief Bug can't steal the card just played.
  update player_hands set cards = jsonb_set(cards, array[p_kind], to_jsonb((cards ->> p_kind)::int - 1))
    where player_id = pl.id;

  -- Golden Thief Bug (snatch): steal 1 random card from victim's hand and give it to the thief.
  if st = 'snatch' and not is_blocked then
    victim_id := tg.id;
    thief_id := case when reflected then reflect_from else pl.id end;
    select k into stolen_card from (
      select e.k from player_hands, jsonb_each_text(cards) as e(k, v)
      where player_id = victim_id and v::int > 0
      order by random() limit 1
    ) s;
    if stolen_card is not null then
      update player_hands set cards = jsonb_set(cards, array[stolen_card], to_jsonb((cards ->> stolen_card)::int - 1))
        where player_id = victim_id;
      update player_hands set cards = public.add_card(cards, stolen_card)
        where player_id = thief_id;
      fx_data := fx_data || jsonb_build_object('stolen', stolen_card);
    end if;
  end if;

  begin
    insert into card_effects (quiz_id, question_id, source_player_id, target_player_id, kind, status, blocked, expires_at, data)
    values (p_quiz, q.id, pl.id, tg.id, p_kind, st, is_blocked, exp, fx_data);
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'card_effects_one_hostile' then
      raise exception 'already_afflicted';
    else
      raise exception 'already_used';
    end if;
  end;
  -- If Kraken lands on a player who already picked a choice answer, apply the -35% cut right away (re-submitting recomputes cleanly).
  if st = 'wound' and not is_blocked and q.type in ('single', 'multiple', 'true_false') then
    update answers set points = round(points * 0.65)
      where question_id = q.id and player_id = tg.id and not skipped and points > 0;
  end if;
  return jsonb_build_object(
    'blocked', is_blocked,
    'blocked_by', blocked_by,
    'guardian', guardian_name,
    'reflected', reflected,
    'reflected_by', reflect_by,
    'stolen', stolen_card,
    'status', st,
    'target', case when reflected then reflect_by else tg.name end,
    'self', self_card
  );
end $$;

-- Merchant class perk: once per quiz, trade 2 cards from hand for 1 fresh random card.
create or replace function public.mulligan_cards(p_quiz uuid, p_drop_a text, p_drop_b text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  qz quizzes; pl players; q questions; h jsonb;
  ca int; cb int; gained text;
begin
  select * into qz from quizzes where id = p_quiz;
  if not found or qz.status <> 'live' or qz.phase <> 'question' then raise exception 'not_accepting'; end if;
  if qz.paused_at is not null then raise exception 'paused'; end if;
  if not coalesce((qz.settings ->> 'cards')::boolean, true) then raise exception 'cards_off'; end if;
  select * into pl from players where quiz_id = p_quiz and user_id = auth.uid() for update;
  if not found then raise exception 'not_joined'; end if;
  if pl.job_class <> 'merchant' then raise exception 'forbidden'; end if;
  if pl.mulligan_used or pl.skill_used then raise exception 'already_used'; end if;
  select * into q from questions where quiz_id = p_quiz and idx = qz.current_index;

  select cards into h from player_hands where player_id = pl.id for update;
  if h is null then raise exception 'no_card'; end if;
  ca := coalesce((h ->> p_drop_a)::int, 0);
  cb := coalesce((h ->> p_drop_b)::int, 0);
  if p_drop_a = p_drop_b then
    if ca < 2 then raise exception 'no_card'; end if;
    h := jsonb_set(h, array[p_drop_a], to_jsonb(ca - 2));
  else
    if ca < 1 or cb < 1 then raise exception 'no_card'; end if;
    h := jsonb_set(h, array[p_drop_a], to_jsonb(ca - 1));
    h := jsonb_set(h, array[p_drop_b], to_jsonb(cb - 1));
  end if;

  gained := public.random_card(p_quiz);
  h := public.add_card(h, gained);
  update player_hands set cards = h where player_id = pl.id;
  update players set mulligan_used = true, skill_used = true where id = pl.id;
  if q.id is not null then
    insert into card_effects (quiz_id, question_id, source_player_id, target_player_id, kind, status, blocked, data)
    values (p_quiz, q.id, pl.id, pl.id, 'class_merchant', 'class_swap', false, '{"label":"Mammonite Swap"}'::jsonb);
  end if;
  return jsonb_build_object('gained', gained, 'hand', h);
end $$;

-- Once-per-match active Ultimate Skill for every RO Job Class (with automatic non-card fallbacks).
create or replace function public.use_class_skill(p_quiz uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  qz quizzes; pl players; q questions;
  cards_on boolean;
  cur_total int := 0;
  gained text := null;
  st text;
  fx_data jsonb := '{}'::jsonb;
  skill_label text;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into qz from quizzes where id = p_quiz;
  if not found or qz.status <> 'live' or qz.phase <> 'question' then raise exception 'not_accepting'; end if;
  if qz.paused_at is not null then raise exception 'paused'; end if;
  if not coalesce((qz.settings ->> 'classes')::boolean, false) then raise exception 'forbidden'; end if;
  select * into pl from players where quiz_id = p_quiz and user_id = auth.uid() for update;
  if not found then raise exception 'not_joined'; end if;
  if pl.job_class is null then raise exception 'forbidden'; end if;
  if pl.skill_used or pl.mulligan_used then raise exception 'already_used'; end if;
  select * into q from questions where quiz_id = p_quiz and idx = qz.current_index;
  if not found then raise exception 'not_accepting'; end if;

  cards_on := coalesce((qz.settings ->> 'cards')::boolean, true);

  -- Score-modifying ultimates must be activated before locking in an answer.
  if (pl.job_class in ('knight', 'hunter', 'bard')
      or (pl.job_class in ('wizard', 'priest', 'assassin', 'merchant', 'crusader') and not cards_on))
     and exists (select 1 from answers where question_id = q.id and player_id = pl.id) then
    raise exception 'already_answered';
  end if;

  if pl.job_class = 'knight' then
    st := 'berserk';
    skill_label := '⚔️ Berserk (2× Streak)';
    fx_data := jsonb_build_object('label', skill_label);
  elsif pl.job_class = 'wizard' then
    if cards_on then
      insert into player_hands (player_id, cards) values (pl.id, '{}') on conflict (player_id) do nothing;
      select coalesce(sum(v::int), 0) into cur_total from player_hands, jsonb_each_text(cards) as e(k, v) where player_id = pl.id;
      if cur_total >= 6 then raise exception 'hand_full'; end if;
      gained := public.random_card(p_quiz);
      update player_hands set cards = public.add_card(cards, gained) where player_id = pl.id;
      st := 'class_draw';
      skill_label := '🔮 Sightrasher (+1 Card)';
      fx_data := jsonb_build_object('label', skill_label, 'gained', gained);
    else
      st := 'class_boost';
      skill_label := '🔮 Sightrasher (+20%)';
      fx_data := jsonb_build_object('label', skill_label, 'mult', 1.2);
    end if;
  elsif pl.job_class = 'priest' then
    if cards_on then
      update players set class_shield = true where id = pl.id;
      update card_effects set blocked = true
        where question_id = q.id and target_player_id = pl.id and source_player_id <> pl.id and not blocked;
      st := 'class_sanctuary';
      skill_label := '✝️ Sanctuary (Shield + Cleanse)';
      fx_data := jsonb_build_object('label', skill_label);
    else
      st := 'class_boost';
      skill_label := '✝️ Sanctuary (+20%)';
      fx_data := jsonb_build_object('label', skill_label, 'mult', 1.2);
    end if;
  elsif pl.job_class = 'assassin' then
    if cards_on then
      st := 'class_cloak';
      skill_label := '🗡️ Cloaking (Untargetable)';
      fx_data := jsonb_build_object('label', skill_label);
    else
      st := 'class_fast8';
      skill_label := '🗡️ Sonic Rush (8s Window)';
      fx_data := jsonb_build_object('label', skill_label);
    end if;
  elsif pl.job_class = 'merchant' then
    if cards_on then
      raise exception 'forbidden';
    else
      st := 'class_boost';
      skill_label := '💰 Greed (+25%)';
      fx_data := jsonb_build_object('label', skill_label, 'mult', 1.25);
    end if;
  elsif pl.job_class = 'hunter' then
    st := 'class_boost';
    skill_label := '🏹 Focus Aim (+25%)';
    fx_data := jsonb_build_object('label', skill_label, 'mult', 1.25);
  elsif pl.job_class = 'crusader' then
    if cards_on then
      update players set class_shield = true where id = pl.id;
      st := 'class_guard';
      skill_label := '🛡️ Guard (Shield Ready)';
      fx_data := jsonb_build_object('label', skill_label);
    else
      st := 'class_boost';
      skill_label := '🛡️ Holy Cross (+20%)';
      fx_data := jsonb_build_object('label', skill_label, 'mult', 1.2);
    end if;
  elsif pl.job_class = 'bard' then
    st := 'class_encore';
    skill_label := '🎵 Encore (100% Speed)';
    fx_data := jsonb_build_object('label', skill_label);
  else
    raise exception 'unknown_action';
  end if;

  update players set skill_used = true where id = pl.id;
  insert into card_effects (quiz_id, question_id, source_player_id, target_player_id, kind, status, blocked, data)
  values (p_quiz, q.id, pl.id, pl.id, 'class_' || pl.job_class, st, false, fx_data);

  return jsonb_build_object('status', st, 'label', skill_label, 'gained', gained);
end $$;

-- Freeze can be broken early by tapping: 6 taps thaw the player.
create or replace function public.thaw_freeze(p_quiz uuid) returns void
language plpgsql security definer set search_path = public as $$
declare pl players; fx card_effects; taps int;
begin
  select * into pl from players where quiz_id = p_quiz and user_id = auth.uid();
  if not found then return; end if;
  select * into fx from card_effects
    where quiz_id = p_quiz and target_player_id = pl.id and status = 'freeze' and not blocked and expires_at > now()
    order by created_at desc limit 1;
  if not found then return; end if;
  taps := coalesce((fx.data ->> 'taps')::int, 0) + 1;
  if taps >= 6 then
    update card_effects set expires_at = now(), data = data || jsonb_build_object('taps', taps) where id = fx.id;
  else
    update card_effects set data = data || jsonb_build_object('taps', taps) where id = fx.id;
  end if;
end $$;

create or replace function public.get_my_cards(p_question uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare q questions; pl players; played jsonb; fx jsonb;
begin
  select * into q from questions where id = p_question;
  if not found then return null; end if;
  select * into pl from players where quiz_id = q.quiz_id and user_id = auth.uid();
  if not found then return null; end if;
  select jsonb_build_object(
      'kind', e.kind,
      'blocked', e.blocked,
      'blocked_by', e.data ->> 'blocked_by',
      'guardian', e.data ->> 'guardian',
      'reflected_by', e.data ->> 'reflected_by',
      'target', case when e.data ? 'reflected_by' then e.data ->> 'reflected_by' when e.source_player_id = e.target_player_id then null else t.name end
    ) into played
    from card_effects e join players t on t.id = e.target_player_id
    where e.question_id = p_question and e.source_player_id = pl.id and e.kind not like 'class_%'
    limit 1;
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'status', e.status, 'blocked', e.blocked,
      'until', e.expires_at, 'since', e.created_at, 'data', e.data,
      'from', case when e.data ? 'reflected_by' then (e.data ->> 'reflected_by') || ' (Maya Reflect!)'
                   when e.source_player_id = pl.id then null else s.name end)), '[]'::jsonb) into fx
    from card_effects e join players s on s.id = e.source_player_id
    where e.question_id = p_question and e.target_player_id = pl.id;
  return jsonb_build_object('hand', coalesce((select cards from player_hands where player_id = pl.id), '{}'::jsonb),
                            'played', played, 'effects', fx);
end $$;

-- A player's own answer; correctness and points stay hidden until the reveal phase.
create or replace function public.get_my_answer(p_question uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a answers; qz quizzes; q questions; pl players; shown boolean;
begin
  select * into a from answers where question_id = p_question and user_id = auth.uid();
  if not found then return null; end if;
  select * into q from questions where id = p_question;
  select * into qz from quizzes where id = q.quiz_id;
  select * into pl from players where id = a.player_id;
  shown := qz.status = 'finished' or q.idx < qz.current_index or (q.idx = qz.current_index and qz.phase = 'reveal');
  return jsonb_build_object('question_id', a.question_id, 'answer', a.answer, 'skipped', a.skipped)
    || case when shown
         then jsonb_build_object('is_correct', a.is_correct, 'points', a.points, 'bonus', a.bonus, 'streak', pl.streak, 'class_proc', a.class_proc)
         else '{}'::jsonb end;
end $$;

-- A player's full recap, available only once the quiz has finished.
create or replace function public.get_my_summary(p_quiz uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare qz quizzes; pl players; res jsonb;
begin
  select * into qz from quizzes where id = p_quiz;
  if not found or qz.status <> 'finished' then return null; end if;
  select * into pl from players where quiz_id = p_quiz and user_id = auth.uid();
  if not found then return null; end if;
  select coalesce(jsonb_agg(item order by idx), '[]'::jsonb) into res from (
    select q.idx,
      jsonb_build_object(
        'idx', q.idx, 'prompt', q.prompt, 'type', q.type,
        'answered', a.id is not null, 'skipped', coalesce(a.skipped, false),
        'is_correct', coalesce(a.is_correct, false), 'points', coalesce(a.points, 0) + coalesce(a.bonus, 0),
        'elapsed_ms', a.elapsed_ms,
        'mine', case
          when a.id is null or a.skipped then null
          when q.type in ('single', 'multiple', 'true_false') then (
            select coalesce(jsonb_agg(coalesce(nullif(o ->> 'text', ''), '(image)')), '[]'::jsonb)
            from jsonb_array_elements(q.options) o where (a.answer -> 'selected') @> to_jsonb(o ->> 'id'))
          when q.type = 'text' then to_jsonb(a.answer ->> 'text')
          when q.type = 'number' then to_jsonb(a.answer ->> 'number')
          when q.type = 'ordering' then (
            select coalesce(jsonb_agg(coalesce(nullif(o ->> 'text', ''), '(item)') order by u.ord), '[]'::jsonb)
            from jsonb_array_elements_text(coalesce(a.answer -> 'order', '[]'::jsonb)) with ordinality as u(oid, ord)
            left join jsonb_array_elements(q.options) o on o ->> 'id' = u.oid)
          when q.type = 'matching' then (
            select coalesce(jsonb_agg(
              coalesce(nullif(o ->> 'text', ''), '(item)') || ' → ' ||
              coalesce(nullif((select r ->> 'text' from jsonb_array_elements(q.extra) r where r ->> 'id' = (a.answer -> 'pairs' ->> (o ->> 'id'))), ''), '—')
              order by u.ord), '[]'::jsonb)
            from jsonb_array_elements(q.options) with ordinality as u(o, ord))
          when q.type = 'pin' then to_jsonb('Pin placed'::text)
          else null end,
        'correct', case
          when q.type in ('single', 'multiple', 'true_false') then (
            select coalesce(jsonb_agg(coalesce(nullif(o ->> 'text', ''), '(image)')), '[]'::jsonb)
            from jsonb_array_elements(q.options) o where (k.key -> 'correct') @> to_jsonb(o ->> 'id'))
          when q.type = 'text' then k.key -> 'accepted'
          when q.type = 'number' then to_jsonb(
            (k.key ->> 'value') ||
            case when coalesce((k.key ->> 'tolerance')::numeric, 0) > 0
              then ' (±' || (k.key ->> 'tolerance') || ')' else '' end)
          when q.type = 'ordering' then (
            select coalesce(jsonb_agg(coalesce(nullif(o ->> 'text', ''), '(item)') order by u.ord), '[]'::jsonb)
            from jsonb_array_elements_text(coalesce(k.key -> 'order', '[]'::jsonb)) with ordinality as u(oid, ord)
            left join jsonb_array_elements(q.options) o on o ->> 'id' = u.oid)
          when q.type = 'matching' then (
            select coalesce(jsonb_agg(
              coalesce(nullif(o ->> 'text', ''), '(item)') || ' → ' ||
              coalesce(nullif((select r ->> 'text' from jsonb_array_elements(q.extra) r where r ->> 'id' = (k.key -> 'pairs' ->> (o ->> 'id'))), ''), '—')
              order by u.ord), '[]'::jsonb)
            from jsonb_array_elements(q.options) with ordinality as u(o, ord))
          else null end
      ) as item
    from questions q
    left join answers a on a.question_id = q.id and a.player_id = pl.id
    left join question_keys k on k.question_id = q.id
    where q.quiz_id = p_quiz
  ) t;
  return jsonb_build_object('score', pl.score, 'rows', res);
end $$;

-- End-of-game fun awards (Menace of Midgard, Most Wanted, Iron Wall, Lightning Reflexes).
create or replace function public.get_quiz_awards(p_quiz uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  qz quizzes;
  menace jsonb; wanted jsonb; iron_wall jsonb; fastest jsonb;
begin
  select * into qz from quizzes where id = p_quiz;
  if not found or qz.status <> 'finished' then return null; end if;
  if not (public.is_host(p_quiz) or public.is_player(p_quiz) or coalesce((qz.settings ->> 'allow_spectators')::boolean, true)) then
    return null;
  end if;

  select jsonb_build_object('name', p.name, 'count', c) into menace from (
    select e.source_player_id, count(*) as c from card_effects e
    where e.quiz_id = p_quiz and e.source_player_id <> e.target_player_id
    group by e.source_player_id order by c desc limit 1
  ) t join players p on p.id = t.source_player_id;

  select jsonb_build_object('name', p.name, 'count', c) into wanted from (
    select e.target_player_id, count(*) as c from card_effects e
    where e.quiz_id = p_quiz and e.source_player_id <> e.target_player_id
    group by e.target_player_id order by c desc limit 1
  ) t join players p on p.id = t.target_player_id;

  select jsonb_build_object('name', p.name, 'count', c) into iron_wall from (
    select e.target_player_id, count(*) as c from card_effects e
    where e.quiz_id = p_quiz and e.source_player_id <> e.target_player_id and e.blocked
    group by e.target_player_id order by c desc limit 1
  ) t join players p on p.id = t.target_player_id;

  select jsonb_build_object('name', p.name, 'avg_s', round((avg_ms / 1000.0)::numeric, 1)) into fastest from (
    select a.player_id, avg(a.elapsed_ms) as avg_ms from answers a
    where a.quiz_id = p_quiz and a.is_correct and not a.skipped
    group by a.player_id order by avg_ms asc limit 1
  ) t join players p on p.id = t.player_id;

  return jsonb_build_object('menace', menace, 'wanted', wanted, 'iron_wall', iron_wall, 'fastest', fastest);
end $$;

-- Correct answer is only revealed to players during the reveal phase.
create or replace function public.get_reveal(p_quiz uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  qz quizzes; q questions; k jsonb;
  p_cnt int; dmg numeric; hp int; mvp_name text;
begin
  select * into qz from quizzes where id = p_quiz;
  if not found then return null; end if;
  if not (public.is_host(p_quiz) or (public.is_player(p_quiz) and qz.status = 'live' and qz.phase = 'reveal')) then
    return null;
  end if;
  select * into q from questions where quiz_id = p_quiz and idx = qz.current_index;
  if not found then return null; end if;
  select qk.key into k from question_keys qk where qk.question_id = q.id;
  if q.is_mvp and qz.phase = 'reveal' and k is not null then
    select count(*) into p_cnt from players where quiz_id = p_quiz;
    hp := greatest(1, ceil(p_cnt * 0.5)::int);
    select coalesce(sum(
      case when a.is_correct then (case when p.job_class = 'hunter' then 2.0 else 1.0 end)
           when not a.skipped and a.points > 0 then (case when p.job_class = 'hunter' then 1.0 else 0.5 end)
           else 0 end
    ), 0) into dmg
      from answers a join players p on p.id = a.player_id where a.question_id = q.id;
    if dmg >= hp then
      select p.name into mvp_name
        from answers a join players p on p.id = a.player_id
        where a.question_id = q.id and a.is_correct
        order by a.elapsed_ms asc, a.created_at asc limit 1;
    end if;
    k := k || jsonb_build_object('mvp', jsonb_build_object(
      'defeated', dmg >= hp, 'damage', dmg, 'hp', hp, 'winner', mvp_name, 'bonus', 300
    ));
  end if;
  return k;
end $$;

-- Read-only big-screen feed. Contains no answer key until the reveal phase.
create or replace function public.get_spectator_state(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  qz quizzes; q questions; k jsonb; answered int := 0;
  p_cnt int := 0; dmg numeric := 0; hp int := 1; mvp_name text;
begin
  select * into qz from quizzes where join_code = upper(trim(p_code));
  if not found or not coalesce((qz.settings ->> 'allow_spectators')::boolean, true) then return null; end if;
  select count(*) into p_cnt from players where quiz_id = qz.id;
  if qz.status = 'live' then
    select * into q from questions where quiz_id = qz.id and idx = qz.current_index;
    if q.id is not null then
      select count(*) into answered from answers where question_id = q.id;
      if qz.phase = 'reveal' then
        select key into k from question_keys where question_id = q.id;
        if q.is_mvp and k is not null then
          hp := greatest(1, ceil(p_cnt * 0.5)::int);
          select coalesce(sum(
            case when a.is_correct then (case when p.job_class = 'hunter' then 2.0 else 1.0 end)
                 when not a.skipped and a.points > 0 then (case when p.job_class = 'hunter' then 1.0 else 0.5 end)
                 else 0 end
          ), 0) into dmg
            from answers a join players p on p.id = a.player_id where a.question_id = q.id;
          if dmg >= hp then
            select p.name into mvp_name
              from answers a join players p on p.id = a.player_id
              where a.question_id = q.id and a.is_correct
              order by a.elapsed_ms asc, a.created_at asc limit 1;
          end if;
          k := k || jsonb_build_object('mvp', jsonb_build_object(
            'defeated', dmg >= hp, 'damage', dmg, 'hp', hp, 'winner', mvp_name, 'bonus', 300
          ));
        end if;
      end if;
    end if;
  end if;
  return jsonb_build_object(
    'server_now', now(),
    'quiz', jsonb_build_object('id', qz.id, 'title', qz.title, 'status', qz.status, 'phase', qz.phase,
      'current_index', qz.current_index, 'question_count', qz.question_count,
      'question_started_at', qz.question_started_at, 'paused_at', qz.paused_at,
      'announcement', qz.announcement, 'join_code', qz.join_code, 'settings', qz.settings),
    'players', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'score', score,
      'team', team, 'streak', streak, 'job_class', job_class, 'joined_at', joined_at)) from players where quiz_id = qz.id), '[]'::jsonb),
    'plays', case when qz.status = 'live' and q.id is not null then coalesce((
      select jsonb_agg(row_obj order by created_at) from (
        select e.created_at, jsonb_build_object('id', e.id, 'kind', e.kind, 'blocked', e.blocked,
          'blocked_by', e.data ->> 'blocked_by', 'guardian', e.data ->> 'guardian', 'label', e.data ->> 'label',
          'from', s.name, 'target', coalesce(e.data ->> 'reflected_by', t.name),
          'reflected_by', e.data ->> 'reflected_by',
          'self', (e.source_player_id = e.target_player_id) and not (e.data ? 'reflected_by'),
          'at', e.created_at) as row_obj
        from card_effects e join players s on s.id = e.source_player_id join players t on t.id = e.target_player_id
        where e.question_id = q.id
        order by e.created_at desc limit 8
      ) sub), '[]'::jsonb) else '[]'::jsonb end,
    'question', case when q.id is null then null else to_jsonb(q) end,
    'key', k,
    'answered', answered,
    'awards', case when qz.status = 'finished' then public.get_quiz_awards(qz.id) else null end);
end $$;

-- Snapshot finished match results into match_history so resetting or editing never wipes past games.
create or replace function public.archive_match(p_quiz uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  qz quizzes;
  p_cnt int;
  q_cnt int;
  win_name text;
  win_score int := 0;
  avg_sc int := 0;
  standings_json jsonb;
  awards_json jsonb;
begin
  select * into qz from quizzes where id = p_quiz;
  if not found then return; end if;
  select count(*) into p_cnt from players where quiz_id = p_quiz;
  if p_cnt = 0 then return; end if;
  select count(*) into q_cnt from questions where quiz_id = p_quiz;

  select coalesce(jsonb_agg(row_obj order by rk), '[]'::jsonb) into standings_json from (
    select
      row_number() over (order by p.score desc, p.joined_at asc) as rk,
      jsonb_build_object(
        'rank', row_number() over (order by p.score desc, p.joined_at asc),
        'name', p.name,
        'score', p.score,
        'team', p.team,
        'job_class', p.job_class,
        'correct', (select count(*) from answers a where a.player_id = p.id and a.is_correct),
        'total', q_cnt
      ) as row_obj
    from players p where p.quiz_id = p_quiz
  ) sub;

  select name, score into win_name, win_score from players
    where quiz_id = p_quiz order by score desc, joined_at asc limit 1;
  select coalesce(round(avg(score))::int, 0) into avg_sc from players where quiz_id = p_quiz;
  awards_json := public.get_quiz_awards(p_quiz);

  insert into match_history (quiz_id, host_id, quiz_title, player_count, question_count, winner_name, winner_score, avg_score, standings, awards)
    values (qz.id, qz.host_id, qz.title, p_cnt, q_cnt, win_name, coalesce(win_score, 0), avg_sc, standings_json, awards_json);
end $$;

create or replace function public.host_advance(p_quiz uuid, p_action text) returns void
language plpgsql security definer set search_path = public as $$
declare
  qz quizzes; q questions; n int; pause_dur interval; cur_qid uuid;
  p_cnt int; a_cnt int; dmg numeric; boss_hp int; mvp_pid uuid;
  siphon_fx record; stolen_pts int; beneficiary uuid; gamble_fx record;
begin
  if not public.is_host(p_quiz) then raise exception 'forbidden'; end if;
  select * into qz from quizzes where id = p_quiz;

  if p_action = 'open' then
    select count(*) into n from questions where quiz_id = p_quiz;
    if n = 0 then raise exception 'no_questions'; end if;
    update quizzes set status = 'lobby', question_count = n, current_index = -1, phase = 'question',
      question_started_at = null, paused_at = null where id = p_quiz;
  elsif p_action = 'close' then
    delete from players where quiz_id = p_quiz;
    delete from bans where quiz_id = p_quiz;
    update quizzes set status = 'draft', current_index = -1, phase = 'question', paused_at = null where id = p_quiz;
  elsif p_action = 'start' then
    update quizzes set status = 'live', current_index = 0, phase = 'question', question_started_at = now(),
      paused_at = null where id = p_quiz and status = 'lobby';
  elsif p_action = 'pause' then
    update quizzes set paused_at = now() where id = p_quiz and status = 'live' and paused_at is null;
  elsif p_action = 'resume' then
    if qz.status = 'live' and qz.paused_at is not null then
      pause_dur := now() - qz.paused_at;
      update quizzes set question_started_at = question_started_at + pause_dur, paused_at = null
        where id = p_quiz;
      select id into cur_qid from questions where quiz_id = p_quiz and idx = qz.current_index;
      if cur_qid is not null then
        -- Extend timed card effects and shift poison's start so pausing never wastes or worsens effects.
        update card_effects
          set expires_at = case when expires_at is not null and expires_at > qz.paused_at then expires_at + pause_dur else expires_at end,
              created_at = case when status = 'poison' then created_at + pause_dur else created_at end
          where question_id = cur_qid and not blocked;
      end if;
    end if;
  elsif p_action = 'reveal' then
    if qz.status = 'live' and qz.phase = 'question' then
      if qz.paused_at is not null then raise exception 'paused'; end if;
      select * into q from questions where quiz_id = p_quiz and idx = qz.current_index;
      select count(*) into p_cnt from players where quiz_id = p_quiz;
      select count(*) into a_cnt from answers where question_id = q.id;
      -- Allow early reveal once every player has submitted an answer.
      if extract(epoch from (now() - qz.question_started_at)) < q.time_limit + 1
         and not (p_cnt > 0 and a_cnt >= p_cnt) then
        raise exception 'too_early';
      end if;
      -- The phase flip doubles as a lock so concurrent reveals can't score twice.
      update quizzes set phase = 'reveal' where id = p_quiz and phase = 'question';
      if found then
        -- Streak bonus: +10% of base points per previous correct answer in a row (max +50%, additive with cards).
        -- Knight perk: extra +10% at 3+ streak; Berserk ultimate doubles streak bonus (min +20%).
        if coalesce((qz.settings ->> 'streaks')::boolean, true) then
          update answers a set
            bonus = round(
              coalesce(nullif(a.base_points, 0), a.points) * (
                case when exists (select 1 from card_effects e where e.question_id = q.id and e.source_player_id = pl.id and e.status = 'berserk' and not e.blocked)
                  then greatest(0.2, 2 * (0.1 * least(pl.streak, 5) + case when pl.job_class = 'knight' and pl.streak >= 3 then 0.1 else 0 end))
                  else (0.1 * least(pl.streak, 5) + case when pl.job_class = 'knight' and pl.streak >= 3 then 0.1 else 0 end)
                end
              )
            ),
            class_proc = case
              when exists (select 1 from card_effects e where e.question_id = q.id and e.source_player_id = pl.id and e.status = 'berserk' and not e.blocked)
                then concat_ws(' · ', a.class_proc, '⚔️ Berserk (2× Streak)')
              when pl.job_class = 'knight' and pl.streak >= 3
                then concat_ws(' · ', a.class_proc, '⚔️ Two-Hand Quicken (+10%)')
              else a.class_proc end
            from players pl
            where a.player_id = pl.id and a.question_id = q.id and a.is_correct;
        elsif coalesce((qz.settings ->> 'classes')::boolean, false) then
          update answers a set
            bonus = round(coalesce(nullif(a.base_points, 0), a.points) *
              case when exists (select 1 from card_effects e where e.question_id = q.id and e.source_player_id = pl.id and e.status = 'berserk' and not e.blocked)
                then 0.2 else 0.1 end),
            class_proc = concat_ws(' · ', a.class_proc,
              case when exists (select 1 from card_effects e where e.question_id = q.id and e.source_player_id = pl.id and e.status = 'berserk' and not e.blocked)
                then '⚔️ Berserk (+20%)' else '⚔️ Two-Hand Quicken (+10%)' end)
            from players pl
            where a.player_id = pl.id and a.question_id = q.id and a.is_correct
              and ((pl.job_class = 'knight' and pl.streak >= 3)
                   or exists (select 1 from card_effects e where e.question_id = q.id and e.source_player_id = pl.id and e.status = 'berserk' and not e.blocked));
        end if;
        -- MVP Boss Round: Hunter deals 2x damage! If room deals 50%+ HP, fastest correct gets +300 bonus and everyone draws 1 card.
        if q.is_mvp then
          boss_hp := greatest(1, ceil(p_cnt * 0.5)::int);
          select coalesce(sum(
            case when a.is_correct then (case when p.job_class = 'hunter' then 2.0 else 1.0 end)
                 when not a.skipped and a.points > 0 then (case when p.job_class = 'hunter' then 1.0 else 0.5 end)
                 else 0 end
          ), 0) into dmg
            from answers a join players p on p.id = a.player_id where a.question_id = q.id;
          if dmg >= boss_hp then
            select player_id into mvp_pid from answers
              where question_id = q.id and is_correct
              order by elapsed_ms asc, created_at asc limit 1;
            if mvp_pid is not null then
              update answers set bonus = bonus + 300 where question_id = q.id and player_id = mvp_pid;
            end if;
          end if;
        end if;
        -- Priest Non-Card Safety Wall: if cards are OFF and Priest misses while holding a streak, save streak once!
        if not coalesce((qz.settings ->> 'cards')::boolean, true) then
          update answers a set class_proc = concat_ws(' · ', a.class_proc, '✝️ Safety Wall (Streak Saved!)')
            from players pl
            where a.player_id = pl.id and a.question_id = q.id
              and pl.job_class = 'priest' and pl.class_shield and pl.streak > 0
              and not a.is_correct and not a.skipped and a.points = 0;
        end if;
        update players pl set
          score = score + coalesce((select sum(a.points + a.bonus) from answers a
                                    where a.player_id = pl.id and a.question_id = q.id), 0),
          class_shield = case
            when not coalesce((qz.settings ->> 'cards')::boolean, true)
                 and pl.job_class = 'priest' and pl.class_shield and pl.streak > 0
                 and not exists (select 1 from answers a where a.player_id = pl.id and a.question_id = q.id and (a.is_correct or a.skipped or a.points > 0))
              then false
            else pl.class_shield end,
          streak = case
            when exists (select 1 from answers a where a.player_id = pl.id and a.question_id = q.id and a.is_correct)
              then pl.streak + 1
            when exists (select 1 from answers a where a.player_id = pl.id and a.question_id = q.id and (a.skipped or a.points > 0))
              then pl.streak
            when not coalesce((qz.settings ->> 'cards')::boolean, true)
                 and pl.job_class = 'priest' and pl.class_shield and pl.streak > 0
              then pl.streak
            else 0 end
          where pl.quiz_id = p_quiz;
        -- Knight Berserk ultimate penalty: -150 pts if the caster missed (0 pts and not skipped).
        for gamble_fx in
          select e.source_player_id from card_effects e
          where e.question_id = q.id and e.status = 'berserk' and not e.blocked
            and not exists (select 1 from answers a where a.question_id = q.id and a.player_id = e.source_player_id and (a.is_correct or a.points > 0 or a.skipped))
        loop
          update players set score = greatest(0, score - 150) where id = gamble_fx.source_player_id;
          update answers set points = points - 150, class_proc = concat_ws(' · ', class_proc, '⚔️ Berserk Backfire (−150)')
            where question_id = q.id and player_id = gamble_fx.source_player_id;
        end loop;
        -- Dracula (Point Siphon): transfer 25% of target's earned points to the caster (or Maya reflector).
        for siphon_fx in
          select e.id, e.source_player_id, e.target_player_id, e.data, coalesce(a.points, 0) as tg_pts
          from card_effects e
          join answers a on a.question_id = e.question_id and a.player_id = e.target_player_id and not a.skipped
          where e.question_id = q.id and e.status = 'siphon' and not e.blocked and a.points > 0
        loop
          stolen_pts := round(siphon_fx.tg_pts * 0.25);
          beneficiary := coalesce((siphon_fx.data ->> 'reflected_from')::uuid, siphon_fx.source_player_id);
          if stolen_pts > 0 and beneficiary <> siphon_fx.target_player_id then
            update answers set points = greatest(0, points - stolen_pts)
              where question_id = q.id and player_id = siphon_fx.target_player_id;
            update players set score = greatest(0, score - stolen_pts) where id = siphon_fx.target_player_id;
            update players set score = score + stolen_pts where id = beneficiary;
            update card_effects set data = data || jsonb_build_object('stolen_pts', stolen_pts) where id = siphon_fx.id;
          end if;
        end loop;
        -- Revived Bloody Knight (All-In Gamble): -300 pts penalty if the caster missed (0 pts and not skipped).
        for gamble_fx in
          select e.source_player_id from card_effects e
          where e.question_id = q.id and e.status = 'gamble' and not e.blocked
            and not exists (select 1 from answers a where a.question_id = q.id and a.player_id = e.source_player_id and (a.is_correct or a.points > 0 or a.skipped))
        loop
          update players set score = greatest(0, score - 300) where id = gamble_fx.source_player_id;
          update answers set points = -300 where question_id = q.id and player_id = gamble_fx.source_player_id;
        end loop;
        if q.is_mvp and dmg >= boss_hp and coalesce((qz.settings ->> 'cards')::boolean, true) then
          perform public.deal_hand(id, 1) from players where quiz_id = p_quiz;
        end if;
        -- Every 3rd question everyone draws a card; the bottom half of the board draws two.
        if coalesce((qz.settings ->> 'cards')::boolean, true) and (qz.current_index + 1) % 3 = 0 then
          perform public.deal_hand(r.id, case when r.rk * 2 > r.total then 2 else 1 end)
            from (select id, row_number() over (order by score desc) as rk, count(*) over () as total
                  from players where quiz_id = p_quiz) r;
        end if;
      end if;
    end if;
  elsif p_action = 'next' then
    if qz.status = 'live' and qz.phase = 'reveal' then
      if qz.current_index + 1 >= qz.question_count then
        update quizzes set status = 'finished', paused_at = null, announcement = null where id = p_quiz;
        perform public.archive_match(p_quiz);
      else
        update quizzes set current_index = current_index + 1, phase = 'question', question_started_at = now(),
          paused_at = null where id = p_quiz;
      end if;
    end if;
  elsif p_action = 'finish' then
    -- Discard unscored answers from an unrevealed question so summaries always match player scores.
    if qz.status = 'live' and qz.phase = 'question' then
      delete from answers where question_id in (
        select id from questions where quiz_id = p_quiz and idx >= qz.current_index
      );
    end if;
    if qz.status <> 'finished' then
      update quizzes set status = 'finished', paused_at = null, announcement = null where id = p_quiz;
      perform public.archive_match(p_quiz);
    end if;
  elsif p_action = 'reset' then
    delete from answers where quiz_id = p_quiz;
    delete from card_effects where quiz_id = p_quiz;
    update player_hands set cards = '{}'::jsonb where player_id in (select id from players where quiz_id = p_quiz);
    update players set score = 0, streak = 0, violations = 0,
      class_shield = coalesce(job_class = 'priest' or (job_class = 'crusader' and coalesce((qz.settings ->> 'team_mode')::boolean, false)), false),
      mulligan_used = false, skill_used = false
      where quiz_id = p_quiz;
    if coalesce((qz.settings ->> 'cards')::boolean, true) then
      perform public.deal_starting_hand(id, p_quiz, job_class, false) from players where quiz_id = p_quiz;
    end if;
    select count(*) into n from questions where quiz_id = p_quiz;
    update quizzes set status = 'lobby', question_count = n, current_index = -1, phase = 'question', question_started_at = null,
      paused_at = null where id = p_quiz;
  else
    raise exception 'unknown_action';
  end if;
end $$;

-- Atomic quiz save: updates/creates quiz, questions, and keys in a single transaction so partial failures never lose questions.
create or replace function public.save_quiz(
  p_quiz_id uuid,
  p_title text,
  p_description text,
  p_settings jsonb,
  p_questions jsonb
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  qz quizzes;
  v_quiz_id uuid;
  item jsonb;
  q_id uuid;
  v_idx int := 0;
begin
  if not public.is_allowed_host() then raise exception 'forbidden'; end if;
  if trim(coalesce(p_title, '')) = '' then raise exception 'invalid_title'; end if;
  if p_questions is null or jsonb_typeof(p_questions) <> 'array' or jsonb_array_length(p_questions) = 0 then
    raise exception 'no_questions';
  end if;

  if p_quiz_id is not null then
    select * into qz from quizzes where id = p_quiz_id and host_id = auth.uid() for update;
    if not found then raise exception 'forbidden'; end if;
    if qz.status in ('lobby', 'live') then raise exception 'quiz_locked'; end if;
    if qz.status = 'finished' then
      delete from players where quiz_id = p_quiz_id;
      delete from bans where quiz_id = p_quiz_id;
    end if;
    update quizzes
      set title = trim(p_title),
          description = trim(coalesce(p_description, '')),
          settings = coalesce(p_settings, '{}'::jsonb),
          status = 'draft',
          current_index = -1,
          phase = 'question',
          question_started_at = null,
          paused_at = null,
          question_count = jsonb_array_length(p_questions)
      where id = p_quiz_id;
    v_quiz_id := p_quiz_id;
    delete from questions where quiz_id = v_quiz_id;
  else
    insert into quizzes (host_id, title, description, settings, question_count)
      values (auth.uid(), trim(p_title), trim(coalesce(p_description, '')), coalesce(p_settings, '{}'::jsonb), jsonb_array_length(p_questions))
      returning id into v_quiz_id;
  end if;

  for item in select value from jsonb_array_elements(p_questions) loop
    q_id := case when p_quiz_id is null then gen_random_uuid() else coalesce(nullif(item ->> 'id', '')::uuid, gen_random_uuid()) end;
    insert into questions (id, quiz_id, idx, type, prompt, image_url, options, extra, time_limit, points, is_mvp)
      values (
        q_id,
        v_quiz_id,
        v_idx,
        item ->> 'type',
        trim(coalesce(item ->> 'prompt', '')),
        nullif(item ->> 'image_url', ''),
        coalesce(item -> 'options', '[]'::jsonb),
        coalesce(item -> 'extra', '[]'::jsonb),
        (item ->> 'time_limit')::int,
        (item ->> 'points')::int,
        coalesce((item ->> 'is_mvp')::boolean, false)
      );
    insert into question_keys (question_id, key)
      values (q_id, coalesce(item -> 'key', '{}'::jsonb));
    v_idx := v_idx + 1;
  end loop;

  return v_quiz_id;
end $$;

revoke execute on function
  public.join_quiz(text, text, text), public.set_my_class(uuid, text), public.rejoin_quiz(text, text, text), public.get_my_pin(uuid),
  public.kick_player(uuid, uuid, boolean), public.unban_player(uuid, uuid), public.set_player_team(uuid, uuid, int),
  public.broadcast_announcement(uuid, text), public.override_answer(uuid, uuid, boolean),
  public.submit_answer(uuid, jsonb), public.get_my_answer(uuid), public.get_my_summary(uuid), public.get_quiz_awards(uuid), public.get_reveal(uuid),
  public.get_spectator_state(text), public.host_advance(uuid, text), public.save_quiz(uuid, text, text, jsonb, jsonb), public.get_quiz_public(text),
  public.play_card(uuid, text, uuid), public.mulligan_cards(uuid, text, text), public.use_class_skill(uuid), public.get_my_cards(uuid), public.thaw_freeze(uuid),
  public.server_time() from public, anon;
-- Internal helpers must not be callable by clients at all.
drop function if exists public.random_card();
revoke execute on function public.deal_hand(uuid, int), public.deal_starting_hand(uuid, uuid, text, boolean), public.resolve_class(jsonb, text), public.random_card(uuid), public.add_card(jsonb, text), public.archive_match(uuid)
  from public, anon, authenticated;
grant execute on function
  public.join_quiz(text, text, text), public.set_my_class(uuid, text), public.rejoin_quiz(text, text, text), public.get_my_pin(uuid),
  public.kick_player(uuid, uuid, boolean), public.unban_player(uuid, uuid), public.set_player_team(uuid, uuid, int),
  public.broadcast_announcement(uuid, text), public.override_answer(uuid, uuid, boolean),
  public.submit_answer(uuid, jsonb), public.get_my_answer(uuid), public.get_my_summary(uuid), public.get_quiz_awards(uuid), public.get_reveal(uuid),
  public.get_spectator_state(text), public.host_advance(uuid, text), public.save_quiz(uuid, text, text, jsonb, jsonb), public.get_quiz_public(text),
  public.play_card(uuid, text, uuid), public.mulligan_cards(uuid, text, text), public.use_class_skill(uuid), public.get_my_cards(uuid), public.thaw_freeze(uuid),
  public.server_time() to authenticated;

-- ───────── Anti-cheat reporting ─────────
create or replace function public.report_violation(p_quiz uuid, p_kind text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_kind not in ('tab_hidden', 'window_blur', 'devtools', 'paste', 'shortcut') then return; end if;
  update players set violations = violations + 1
    where quiz_id = p_quiz and user_id = auth.uid()
      and exists (select 1 from quizzes where id = p_quiz and status = 'live' and phase = 'question' and paused_at is null);
end $$;
revoke execute on function public.report_violation(uuid, text) from public, anon;
grant execute on function public.report_violation(uuid, text) to authenticated;

-- ───────── Realtime ─────────
do $$
declare t text;
begin
  foreach t in array array['quizzes', 'players', 'answers', 'card_effects'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ───────── Storage (question images) ─────────
insert into storage.buckets (id, name, public) values ('quiz-images', 'quiz-images', true)
  on conflict (id) do nothing;
drop policy if exists "hosts upload quiz images" on storage.objects;
create policy "hosts upload quiz images" on storage.objects for insert to authenticated
  with check (bucket_id = 'quiz-images'
    and public.is_allowed_host()
    and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "hosts delete quiz images" on storage.objects;
create policy "hosts delete quiz images" on storage.objects for delete to authenticated
  using (bucket_id = 'quiz-images' and (storage.foldername(name))[1] = auth.uid()::text);

-- Old power-ups were replaced by cards (Phreeoni = double, Osiris = skip, Doppelganger = 50/50).
drop function if exists public.use_powerup(uuid, text);
drop function if exists public.get_my_powerups(uuid);
drop table if exists public.powerup_uses;
alter table public.players drop column if exists powerups;
