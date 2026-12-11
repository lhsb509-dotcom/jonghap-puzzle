-- ============================================================================
-- SUDOKU DAILY – BINGO & LUCKY EXPANSION
-- Supabase PostgreSQL Schema + Row Level Security (MODULE 7)
-- ============================================================================

create extension if not exists "pgcrypto";

-- 0. 기존 SUDOKU DAILY 공통 회원/프로필/친구 테이블
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null,
  nickname text not null,
  avatar_color text not null default '#38bdf8',
  avatar_emoji text not null default '🎯',
  invite_code text unique not null,
  created_at timestamptz not null default now()
);

create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles(id) on delete cascade,
  addressee_id uuid not null references public.profiles(id) on delete cascade,
  status text not null check (status in ('pending', 'accepted', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (requester_id, addressee_id)
);

create table if not exists public.sudoku_rooms (
  id uuid primary key default gen_random_uuid(),
  room_code text unique not null,
  host_id uuid not null references public.profiles(id) on delete cascade,
  difficulty text not null check (difficulty in ('easy', 'medium', 'hard', 'expert')),
  puzzle_json jsonb not null,
  solution_json jsonb not null,
  status text not null default 'waiting' check (status in ('waiting', 'playing', 'finished')),
  winner_id uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

-- 1. FRIENDS BINGO 테이블 (MODULE 1 & 7)
create table if not exists public.bingo_rooms (
  id uuid primary key default gen_random_uuid(),
  room_code text unique not null,
  title text not null default 'FRIENDS BINGO',
  host_id uuid not null references public.profiles(id) on delete cascade,
  mode text not null default '3line' check (mode in ('normal', '1line', '2line', '3line', 'full', 'speed')),
  max_players int not null default 8 check (max_players between 2 and 8),
  use_free_center boolean not null default true,
  draw_interval_sec int not null default 4,
  status text not null default 'waiting' check (status in ('waiting', 'playing', 'finished')),
  seed_hash text not null default '',
  raw_seed_revealed text not null default '',
  round_no int not null default 1,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.bingo_participants (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.bingo_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  nickname text not null,
  avatar_emoji text not null default '🎯',
  is_ready boolean not null default false,
  is_host boolean not null default false,
  connected boolean not null default true,
  bingo_lines int not null default 0,
  finish_rank int,
  joined_at timestamptz not null default now(),
  unique (room_id, user_id)
);

create table if not exists public.bingo_boards (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.bingo_rooms(id) on delete cascade,
  round_no int not null default 1,
  user_id uuid not null references public.profiles(id) on delete cascade,
  grid_json jsonb not null,
  marked_json jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  unique (room_id, round_no, user_id)
);

create table if not exists public.bingo_draws (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.bingo_rooms(id) on delete cascade,
  round_no int not null default 1,
  draw_order int not null,
  number int not null check (number between 1 and 75),
  drawn_at timestamptz not null default now(),
  unique (room_id, round_no, draw_order),
  unique (room_id, round_no, number)
);

create table if not exists public.bingo_results (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.bingo_rooms(id) on delete cascade,
  round_no int not null default 1,
  user_id uuid not null references public.profiles(id) on delete cascade,
  rank_no int not null,
  bingo_lines int not null default 0,
  total_draws int not null default 0,
  won boolean not null default false,
  created_at timestamptz not null default now()
);

-- 2. FRIENDS LUCKY 테이블 (MODULE 2, 3 & 7)
create table if not exists public.lucky_rooms (
  id uuid primary key default gen_random_uuid(),
  room_code text unique not null,
  host_id uuid not null references public.profiles(id) on delete cascade,
  game_type text not null check (game_type in ('roulette', 'draw_lots', 'ladder', 'bomb', 'random_order', 'random_winner', 'dud_pick', 'custom')),
  title text not null default 'FRIENDS LUCKY',
  max_players int not null default 20 check (max_players between 2 and 20),
  status text not null default 'waiting' check (status in ('waiting', 'playing', 'finished')),
  seed_hash text not null default '',
  raw_seed_revealed text not null default '',
  round_no int not null default 1,
  state_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.lucky_participants (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.lucky_rooms(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  display_name text not null,
  avatar_emoji text not null default '🎲',
  is_ready boolean not null default false,
  is_host boolean not null default false,
  joined_at timestamptz not null default now()
);

create table if not exists public.lucky_game_settings (
  room_id uuid primary key references public.lucky_rooms(id) on delete cascade,
  settings_json jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.lucky_results (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.lucky_rooms(id) on delete cascade,
  round_no int not null default 1,
  game_type text not null,
  result_json jsonb not null,
  seed_hash text not null,
  raw_seed text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.custom_lucky_games (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  base_game_type text not null default 'custom',
  participants_json jsonb not null default '[]'::jsonb,
  outcomes_json jsonb not null default '[]'::jsonb,
  winner_count int not null default 1,
  dud_count int not null default 1,
  reveal_mode text not null default 'instant',
  duration_sec int not null default 15,
  theme text not null default 'neon',
  sound_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. 통합 게임 기록 테이블 (MODULE 6 & 7)
create table if not exists public.game_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  game_category text not null check (game_category in ('sudoku', 'bingo', 'lucky')),
  sub_mode text not null default '',
  room_code text default '',
  won boolean not null default false,
  is_first_place boolean not null default false,
  is_picked boolean not null default false,
  completed boolean not null default true,
  score int not null default 0,
  elapsed_seconds int not null default 0,
  activity_points int not null default 10,
  meta_json jsonb not null default '{}'::jsonb,
  played_at timestamptz not null default now()
);

create index if not exists idx_game_history_user_cat on public.game_history (user_id, game_category, played_at desc);
create index if not exists idx_bingo_draws_room on public.bingo_draws (room_id, round_no, draw_order);

-- ============================================================================
-- ROW LEVEL SECURITY (RLS) 정책 — 서버 검증 결과 저장 및 방 참가자 접근 제한
-- ============================================================================
alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.sudoku_rooms enable row level security;
alter table public.bingo_rooms enable row level security;
alter table public.bingo_participants enable row level security;
alter table public.bingo_boards enable row level security;
alter table public.bingo_draws enable row level security;
alter table public.bingo_results enable row level security;
alter table public.lucky_rooms enable row level security;
alter table public.lucky_participants enable row level security;
alter table public.lucky_game_settings enable row level security;
alter table public.lucky_results enable row level security;
alter table public.custom_lucky_games enable row level security;
alter table public.game_history enable row level security;

-- 프로필: 인증 사용자 조회 가능, 본인만 수정
create policy "profiles_select_all" on public.profiles for select using (true);
create policy "profiles_update_own" on public.profiles for update using (auth.uid() = id);

-- 친구: 본인 관련 요청만 조회/수정
create policy "friendships_own" on public.friendships
  for all using (auth.uid() = requester_id or auth.uid() = addressee_id);

-- 빙고 방/참가자/보드/추첨/결과: 방 참가자만 열람, 쓰기는 service_role(서버 검증) 전담
create policy "bingo_rooms_read" on public.bingo_rooms
  for select using (
    host_id = auth.uid()
    or exists (select 1 from public.bingo_participants bp where bp.room_id = bingo_rooms.id and bp.user_id = auth.uid())
  );

create policy "bingo_participants_read" on public.bingo_participants
  for select using (
    user_id = auth.uid()
    or exists (select 1 from public.bingo_participants bp where bp.room_id = bingo_participants.room_id and bp.user_id = auth.uid())
  );

-- 자신의 빙고판은 본인만 열람 (게임 종료 후 전체 공개)
create policy "bingo_boards_own_read" on public.bingo_boards
  for select using (
    user_id = auth.uid()
    or exists (select 1 from public.bingo_rooms r where r.id = bingo_boards.room_id and r.status = 'finished')
  );

create policy "bingo_draws_participant_read" on public.bingo_draws
  for select using (
    exists (select 1 from public.bingo_participants bp where bp.room_id = bingo_draws.room_id and bp.user_id = auth.uid())
  );

create policy "bingo_results_read" on public.bingo_results for select using (true);

-- 복불복 방/참가자/설정/결과: 참가자 열람, 게임 시작 전 결과 비공개
create policy "lucky_rooms_read" on public.lucky_rooms
  for select using (
    host_id = auth.uid()
    or exists (select 1 from public.lucky_participants lp where lp.room_id = lucky_rooms.id and lp.user_id = auth.uid())
  );

create policy "lucky_participants_read" on public.lucky_participants
  for select using (
    user_id = auth.uid()
    or exists (select 1 from public.lucky_participants lp where lp.room_id = lucky_participants.room_id and lp.user_id = auth.uid())
  );

create policy "lucky_settings_read" on public.lucky_game_settings
  for select using (
    exists (select 1 from public.lucky_rooms lr where lr.id = lucky_game_settings.room_id and (
      lr.host_id = auth.uid()
      or exists (select 1 from public.lucky_participants lp where lp.room_id = lr.id and lp.user_id = auth.uid())
    ))
  );

create policy "lucky_results_read_after_finish" on public.lucky_results
  for select using (
    exists (select 1 from public.lucky_rooms lr where lr.id = lucky_results.room_id and lr.status = 'finished')
  );

-- 사용자 지정 복불복: 본인 소유만 CRUD
create policy "custom_lucky_owner" on public.custom_lucky_games
  for all using (owner_id = auth.uid());

-- 게임 기록: 전체 랭킹 산출용 조회 허용, 삽입/수정은 서버(service_role)만 허용
create policy "game_history_read" on public.game_history for select using (true);
