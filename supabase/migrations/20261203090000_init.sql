-- Magnus: player keys, cloud saves and the weekly leaderboard. Only the server reads or
-- writes these tables (it connects as the owner); row level security is on with no
-- policies, so the public API keys can't reach any of it.

-- A player is a name and the hash of a secret key. No email, no password, no IP address.
create table players (
  id uuid primary key default gen_random_uuid(),
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  name text not null check (char_length(name) between 1 and 32),
  created_at timestamptz not null default now()
);

-- A career save, backed up from the browser. It holds the career, never a swing trace.
create table cloud_saves (
  player_id uuid not null references players (id) on delete cascade,
  career_id text not null check (char_length(career_id) between 1 and 64),
  save jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (player_id, career_id)
);

-- One card per player per week: the first verified round you post is the one that counts,
-- as in a medal competition. And one card per round: the fingerprint is the hash of the
-- sim's final state, so the same swings can't be posted again under a second name.
create table weekly_entries (
  id bigint generated always as identity primary key,
  player_id uuid not null references players (id) on delete cascade,
  week text not null check (week ~ '^[0-9]{4}-W[0-9]{2}$'),
  course text not null,
  total integer not null check (total > 0),
  to_par integer not null,
  scores integer[] not null,
  fingerprint text not null,
  sim_version integer not null,
  created_at timestamptz not null default now(),
  unique (player_id, week),
  unique (week, fingerprint)
);
create index weekly_entries_board on weekly_entries (week, total, created_at);

-- The swings behind a posted card, kept only while the board can still be checked: a week
-- after the event closes they're deleted, and a player can delete theirs at any time. The
-- score stays, because it was verified when it was posted.
create table weekly_traces (
  entry_id bigint primary key references weekly_entries (id) on delete cascade,
  trace jsonb not null,
  expires_at timestamptz not null
);
create index weekly_traces_expiry on weekly_traces (expires_at);

alter table players enable row level security;
alter table cloud_saves enable row level security;
alter table weekly_entries enable row level security;
alter table weekly_traces enable row level security;
