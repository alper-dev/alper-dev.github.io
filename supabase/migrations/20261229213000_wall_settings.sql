-- Runtime wall settings: the owner can pause posting with a custom message
-- and open it again without a redeploy.

create table if not exists public.wall_settings (
  id boolean primary key default true check (id),
  posting_paused boolean not null default false,
  paused_message text,
  updated_at timestamptz not null default now(),
  constraint wall_settings_message_len check (
    paused_message is null or char_length(paused_message) between 1 and 300
  )
);

insert into public.wall_settings (id, posting_paused, paused_message)
values (true, false, null)
on conflict (id) do nothing;

alter table public.wall_settings enable row level security;

drop policy if exists "anyone can read wall_settings" on public.wall_settings;
create policy "anyone can read wall_settings"
  on public.wall_settings for select
  to anon, authenticated
  using (true);

alter publication supabase_realtime add table public.wall_settings;
