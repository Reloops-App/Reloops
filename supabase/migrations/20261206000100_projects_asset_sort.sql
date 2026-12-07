-- The project's last chosen file sort on the project page. Share links of the
-- project show files in this order. Null = the default order (date added,
-- newest first), which is what share links always showed, so nothing changes
-- until someone picks a sort. Keys/directions mirror shared/shareLinkSort.ts.
alter table public.projects add column if not exists asset_sort_key text;
alter table public.projects add column if not exists asset_sort_dir text;

alter table public.projects drop constraint if exists projects_asset_sort_key_check;
alter table public.projects add constraint projects_asset_sort_key_check
  check (asset_sort_key is null or asset_sort_key in ('name', 'createdAt', 'updatedAt', 'fileExtension', 'fileType', 'sizeBytes', 'status'));

alter table public.projects drop constraint if exists projects_asset_sort_dir_check;
alter table public.projects add constraint projects_asset_sort_dir_check
  check (asset_sort_dir is null or asset_sort_dir in ('asc', 'desc'));

alter table public.projects drop constraint if exists projects_asset_sort_pair_check;
alter table public.projects add constraint projects_asset_sort_pair_check
  check ((asset_sort_key is null) = (asset_sort_dir is null));
