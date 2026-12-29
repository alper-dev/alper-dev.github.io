-- Permanent ban list for wall posters (stored as the same IP hashes used by
-- wall_post_events) and the one-time cleanup of the current wall.

create table if not exists public.wall_bans (
  ip_hash text primary key,
  created_at timestamptz not null default now()
);

alter table public.wall_bans enable row level security;
-- No policies: only the service role (Edge Functions) can read or write this table.

-- Ban the owners of every post that exists right now. Each post's event is
-- recorded right after it is inserted, so pair each post with the first event
-- at or after its timestamp.
insert into public.wall_bans (ip_hash)
select distinct matched.ip_hash
from public.wall_posts p
join lateral (
  select ev.ip_hash
  from public.wall_post_events ev
  where ev.created_at >= p.created_at
  order by ev.created_at
  limit 1
) matched on true
on conflict (ip_hash) do nothing;

-- Remove all current posts and the old rate-limit events. (Drawing files are
-- removed through the Storage API; there were no drawing posts at cleanup.)
delete from public.wall_posts;
delete from public.wall_post_events;
