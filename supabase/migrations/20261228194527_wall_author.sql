-- Optional display name for wall posts.

alter table public.wall_posts
  add column if not exists author text
  constraint wall_posts_author_len check (author is null or char_length(author) between 1 and 40);
