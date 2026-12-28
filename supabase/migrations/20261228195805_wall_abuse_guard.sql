-- Wall write guard: all posts and drawing uploads now go through the
-- create-wall-post Edge Function so they can be validated and rate limited.

create table if not exists public.wall_post_events (
  id bigint generated always as identity primary key,
  ip_hash text not null,
  created_at timestamptz not null default now()
);

create index if not exists wall_post_events_ip_time_idx
  on public.wall_post_events (ip_hash, created_at desc);

create index if not exists wall_post_events_time_idx
  on public.wall_post_events (created_at desc);

alter table public.wall_post_events enable row level security;
-- No policies: only the service role (Edge Functions) can read or write this table.

drop policy if exists "anyone can post wall_posts" on public.wall_posts;
drop policy if exists "anyone can upload wall drawings" on storage.objects;
