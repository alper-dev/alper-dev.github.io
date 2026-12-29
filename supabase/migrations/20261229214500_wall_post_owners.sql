-- Private mapping from each post to its owner's IP hash, so the site owner
-- can ban a post's owner and remove all posts from that owner.

create table if not exists public.wall_post_owners (
  post_id uuid primary key references public.wall_posts(id) on delete cascade,
  ip_hash text not null
);

create index if not exists wall_post_owners_ip_hash_idx
  on public.wall_post_owners (ip_hash);

alter table public.wall_post_owners enable row level security;
-- No policies: only the service role (Edge Functions) can read or write this table.

-- Backfill any posts that already exist, pairing each with the first event
-- recorded at or after it was inserted.
insert into public.wall_post_owners (post_id, ip_hash)
select p.id, matched.ip_hash
from public.wall_posts p
join lateral (
  select ev.ip_hash
  from public.wall_post_events ev
  where ev.created_at >= p.created_at
  order by ev.created_at
  limit 1
) matched on true
on conflict (post_id) do nothing;
