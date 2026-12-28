-- Wall: notes and drawings posted from the site.

create table if not exists public.wall_posts (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('note', 'drawing')),
  body text,
  drawing_path text,
  created_at timestamptz not null default now(),
  constraint wall_posts_shape check (
    (kind = 'note' and body is not null and char_length(body) between 1 and 500)
    or (kind = 'drawing' and drawing_path is not null)
  )
);

create index if not exists wall_posts_created_at_idx on public.wall_posts (created_at desc);

alter table public.wall_posts enable row level security;

drop policy if exists "anyone can read wall_posts" on public.wall_posts;
create policy "anyone can read wall_posts"
  on public.wall_posts for select
  to anon, authenticated
  using (true);

drop policy if exists "anyone can post wall_posts" on public.wall_posts;
create policy "anyone can post wall_posts"
  on public.wall_posts for insert
  to anon, authenticated
  with check (true);

-- No update or delete policy for anon: delete bad posts in the dashboard.

insert into storage.buckets (id, name, public)
values ('wall-drawings', 'wall-drawings', true)
on conflict (id) do nothing;

drop policy if exists "anyone can read wall drawings" on storage.objects;
create policy "anyone can read wall drawings"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'wall-drawings');

drop policy if exists "anyone can upload wall drawings" on storage.objects;
create policy "anyone can upload wall drawings"
  on storage.objects for insert
  to anon, authenticated
  with check (bucket_id = 'wall-drawings');

-- Supabase realtime for live new posts.
alter publication supabase_realtime add table public.wall_posts;
