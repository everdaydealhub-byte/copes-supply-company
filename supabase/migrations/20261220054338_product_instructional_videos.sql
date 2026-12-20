begin;
create table public.product_instructional_videos (
    product_id uuid primary key references public.products(id) on delete cascade,
    videos jsonb not null default '[]'::jsonb
);
alter table public.product_instructional_videos enable row level security;
revoke all on public.product_instructional_videos from public, anon, authenticated;
grant select, insert, update on public.product_instructional_videos to authenticated;

create policy "Owner MFA manages product videos"
on public.product_instructional_videos for all to authenticated
using ((select auth.uid()) = 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid
       and (select auth.jwt()->>'aal') = 'aal2')
with check ((select auth.uid()) = 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4'::uuid
            and (select auth.jwt()->>'aal') = 'aal2');

create function public.valid_product_instructional_videos(entries jsonb)
returns boolean language sql immutable set search_path = '' as $$
    select case when jsonb_typeof(entries) = 'array' then
      jsonb_array_length(entries) <= 24
      and not exists (
        select 1 from jsonb_array_elements(entries) as v(item)
        where jsonb_typeof(item) is distinct from 'object'
           or jsonb_typeof(item->'id') is distinct from 'string'
           or coalesce(item->>'id','') !~ '^[A-Za-z0-9_-]{11}$'
           or jsonb_typeof(item->'title') is distinct from 'string'
           or char_length(btrim(coalesce(item->>'title',''))) not between 1 and 120
           or jsonb_typeof(item->'enabled') is distinct from 'boolean'
      )
      and jsonb_array_length(entries) = (
        select count(distinct item->>'id') from jsonb_array_elements(entries) as v(item)
      )
    else false end
$$;
revoke all on function public.valid_product_instructional_videos(jsonb) from public, anon;
grant execute on function public.valid_product_instructional_videos(jsonb) to authenticated;
alter table public.product_instructional_videos add constraint valid_product_video_entries
check (public.valid_product_instructional_videos(videos));

create function public.storefront_product_instructional_videos()
returns table(product_id uuid, videos jsonb)
language sql stable security definer set search_path = '' as $$
    select pv.product_id,
           jsonb_agg(jsonb_build_object('id', v.item->>'id', 'title', v.item->>'title')
                     order by v.position)
    from public.product_instructional_videos pv
    join public.products p on p.id = pv.product_id
    cross join lateral jsonb_array_elements(pv.videos) with ordinality as v(item, position)
    where p.active and p.draft is not true and v.item->'enabled' = 'true'::jsonb
    group by pv.product_id
    order by pv.product_id
$$;
revoke all on function public.storefront_product_instructional_videos() from public, authenticated;
grant execute on function public.storefront_product_instructional_videos() to anon;
commit;
