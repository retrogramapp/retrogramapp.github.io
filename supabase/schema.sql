-- =============================================================
-- Retrogram v2 database setup (full 2014-era social features)
-- Matches the live migrations applied on project opcfczxvewipguhvrtmh.
-- =============================================================

create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  username    text not null unique
              check (username ~ '^[a-z0-9_.]{3,30}$'),
  full_name   text check (char_length(full_name) <= 60),
  bio         text check (char_length(bio) <= 150),
  website     text check (website is null or char_length(website) <= 120),
  is_private  boolean not null default false,
  avatar_url  text,
  created_at  timestamptz not null default now()
);

create table if not exists public.posts (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles (id) on delete cascade,
  image_url      text not null,
  image_path     text not null,
  caption        text check (char_length(caption) <= 2200),
  filter         text,
  location       text check (location is null or char_length(location) <= 80),
  location_lower text generated always as (lower(location)) stored,
  media_type     text not null default 'image' check (media_type in ('image', 'video')),
  video_url      text,
  video_path     text,
  duration_sec   numeric(4,1) check (duration_sec is null or (duration_sec > 0 and duration_sec <= 16)),
  hashtags       text[] not null default '{}',
  created_at     timestamptz not null default now()
);
create index if not exists posts_user_created_idx on public.posts (user_id, created_at desc);
create index if not exists posts_created_idx on public.posts (created_at desc);
create index if not exists posts_hashtags_gin_idx on public.posts using gin (hashtags);
create index if not exists posts_location_lower_idx on public.posts (location_lower, created_at desc) where location_lower is not null;

create table if not exists public.follows (
  follower_id  uuid not null references public.profiles (id) on delete cascade,
  following_id uuid not null references public.profiles (id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (follower_id, following_id),
  check (follower_id <> following_id)
);
create index if not exists follows_following_idx on public.follows (following_id);
create index if not exists follows_follower_created_idx on public.follows (follower_id, created_at desc);

create table if not exists public.likes (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  post_id    uuid not null references public.posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);
create index if not exists likes_post_idx on public.likes (post_id);
create index if not exists likes_user_created_idx on public.likes (user_id, created_at desc);

create table if not exists public.comments (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references public.posts (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  body       text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists comments_post_idx on public.comments (post_id, created_at);
create index if not exists comments_user_created_idx on public.comments (user_id, created_at desc);

create table if not exists public.blocks (
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index if not exists blocks_blocked_idx on public.blocks (blocked_id);

create table if not exists public.follow_requests (
  requester_id uuid not null references public.profiles (id) on delete cascade,
  target_id    uuid not null references public.profiles (id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (requester_id, target_id),
  check (requester_id <> target_id)
);
create index if not exists follow_requests_target_idx on public.follow_requests (target_id, created_at desc);

create table if not exists public.post_tags (
  id             uuid primary key default gen_random_uuid(),
  post_id        uuid not null references public.posts (id) on delete cascade,
  tagged_user_id uuid not null references public.profiles (id) on delete cascade,
  x              numeric(5,4) not null default 0.5 check (x >= 0 and x <= 1),
  y              numeric(5,4) not null default 0.5 check (y >= 0 and y <= 1),
  created_at     timestamptz not null default now(),
  unique (post_id, tagged_user_id)
);
create index if not exists post_tags_post_idx on public.post_tags (post_id);
create index if not exists post_tags_user_created_idx on public.post_tags (tagged_user_id, created_at desc);

create table if not exists public.direct_messages (
  id             uuid primary key default gen_random_uuid(),
  sender_id      uuid not null references public.profiles (id) on delete cascade,
  recipient_id   uuid not null references public.profiles (id) on delete cascade,
  body           text check (body is null or char_length(body) <= 1000),
  image_url      text,
  image_path     text,
  shared_post_id uuid references public.posts (id) on delete set null,
  read_at        timestamptz,
  created_at     timestamptz not null default now(),
  check (sender_id <> recipient_id),
  check (body is not null or image_url is not null or shared_post_id is not null)
);
create index if not exists dm_sender_recipient_idx on public.direct_messages (sender_id, recipient_id, created_at desc);
create index if not exists dm_recipient_sender_idx on public.direct_messages (recipient_id, sender_id, created_at desc);
create index if not exists dm_unread_idx on public.direct_messages (recipient_id, created_at desc) where read_at is null;
create index if not exists dm_shared_post_idx on public.direct_messages (shared_post_id) where shared_post_id is not null;

create table if not exists public.reports (
  id          uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  target_type text not null check (target_type in ('post', 'user', 'comment')),
  target_id   uuid not null,
  reason      text not null check (char_length(reason) between 2 and 120),
  details     text check (details is null or char_length(details) <= 500),
  created_at  timestamptz not null default now()
);
create index if not exists reports_reporter_idx on public.reports (reporter_id, created_at desc);

create table if not exists public.bookmarks (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  post_id    uuid not null references public.posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);
create index if not exists bookmarks_user_created_idx on public.bookmarks (user_id, created_at desc);
create index if not exists bookmarks_post_idx on public.bookmarks (post_id);
