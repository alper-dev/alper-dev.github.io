-- Post deletion now goes through the delete-wall-post Edge Function,
-- because deleting storage objects is only allowed through the Storage API.

drop function if exists public.delete_wall_post(uuid, text);
