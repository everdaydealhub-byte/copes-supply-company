create table public.homepage_maintenance (
    id boolean primary key default true check (id),
    channel_url text not null default '' check (char_length(channel_url) <= 420),
    videos jsonb not null default '[]'::jsonb
        check (case when jsonb_typeof(videos) = 'array' then jsonb_array_length(videos) <= 12 else false end)
);
alter table public.homepage_maintenance enable row level security;
revoke all on public.homepage_maintenance from public, anon, authenticated;
grant select on public.homepage_maintenance to anon, authenticated;
grant update (channel_url, videos) on public.homepage_maintenance to authenticated;
create policy "Public reads homepage maintenance" on public.homepage_maintenance
    for select to anon, authenticated using (true);
create policy "Owner edits homepage maintenance" on public.homepage_maintenance
    for update to authenticated
    using ((select auth.uid()) = 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid)
    with check ((select auth.uid()) = 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid);
insert into public.homepage_maintenance default values;
