-- Let visitors delete their own posts with a secret token kept in their browser.

alter table public.wall_posts
  add column if not exists delete_hash text;

-- Deletes a post (and its drawing file) when the token hashes to the stored value.
create or replace function public.delete_wall_post(p_id uuid, p_token text)
returns boolean
language plpgsql
security definer
set search_path = public, storage
as $$
declare
  v_path text;
  v_hash text;
begin
  select drawing_path, delete_hash
    into v_path, v_hash
    from public.wall_posts
   where id = p_id;

  if not found or v_hash is null
     or v_hash <> encode(sha256(convert_to(p_token, 'UTF8')), 'hex') then
    return false;
  end if;

  delete from public.wall_posts where id = p_id;

  if v_path is not null then
    delete from storage.objects
     where bucket_id = 'wall-drawings' and name = v_path;
  end if;

  return true;
end;
$$;

revoke all on function public.delete_wall_post(uuid, text) from public;
grant execute on function public.delete_wall_post(uuid, text) to anon, authenticated;
