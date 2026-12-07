-- Personal favorites: a user can star projects and project folders.
-- Purely additive. Clients never touch this table directly; the `favorites`
-- edge function (service role) does all reads/writes and access checks.

create table if not exists public.user_favorites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid null references public.projects(id) on delete cascade,
  folder_id uuid null references public.folders(id) on delete cascade,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  constraint user_favorites_one_target check (num_nonnulls(project_id, folder_id) = 1)
);

-- NULLs are distinct, so these only constrain the column that is set.
create unique index if not exists user_favorites_user_project_idx
  on public.user_favorites (user_id, project_id);
create unique index if not exists user_favorites_user_folder_idx
  on public.user_favorites (user_id, folder_id);

create index if not exists user_favorites_user_workspace_sort_idx
  on public.user_favorites (user_id, workspace_id, sort_order, created_at);

-- FK lookups for cascades from projects / folders.
create index if not exists user_favorites_project_idx
  on public.user_favorites (project_id) where project_id is not null;
create index if not exists user_favorites_folder_idx
  on public.user_favorites (folder_id) where folder_id is not null;

alter table public.user_favorites enable row level security;
revoke all on public.user_favorites from anon, authenticated;
