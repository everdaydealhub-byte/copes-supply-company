-- Use only in the synthetic staging project; all rows roll back.
begin;
select set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
do $t$ begin
  begin
    insert into public.storefront_category_pictures values ('synthetic sample','data:image/jpeg;base64,'||repeat('a',40));
    raise exception 'FAIL customer insert';
  exception when insufficient_privilege then null; end;
end $t$;
reset role;
select set_config('request.jwt.claims','{"sub":"a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4","role":"authenticated","aal":"aal1"}',true);
set local role authenticated;
do $t$ begin
  begin
    insert into public.storefront_category_pictures values ('synthetic sample','data:image/jpeg;base64,'||repeat('a',40));
    raise exception 'FAIL owner AAL1 insert';
  exception when insufficient_privilege then null; end;
end $t$;
reset role;
select set_config('request.jwt.claims','{"sub":"a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
do $t$ begin
    insert into public.storefront_category_pictures values ('synthetic sample','data:image/jpeg;base64,'||repeat('a',40)), ('synthetic other','data:image/jpeg;base64,'||repeat('c',40));
    insert into public.storefront_category_pictures values ('synthetic sample','data:image/webp;base64,'||repeat('b',40))
      on conflict(category_key) do update set image_data=excluded.image_data;
    if (select count(*) from public.storefront_category_pictures) <> 2 then raise exception 'FAIL owner insert'; end if;
    begin
      insert into public.storefront_category_pictures values ('invalid','data:image/svg+xml;base64,'||repeat('a',40));
      raise exception 'FAIL invalid image';
    exception when check_violation then null; end;
end $t$;
reset role;
select set_config('request.jwt.claims','{"role":"anon"}',true);
set local role anon;
do $t$ begin
    if (select count(*) from public.storefront_category_pictures) <> 2 then raise exception 'FAIL anon read'; end if;
    if (select image_data from public.storefront_category_pictures where category_key='synthetic sample') <> 'data:image/webp;base64,'||repeat('b',40) then raise exception 'FAIL replace'; end if;
    begin
      delete from public.storefront_category_pictures;
      raise exception 'FAIL anon delete';
    exception when insufficient_privilege then null; end;
end $t$;
reset role;
select set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
do $t$ declare n int; begin
    update public.storefront_category_pictures set image_data='data:image/jpeg;base64,'||repeat('z',40);
    get diagnostics n=row_count;
    if n<>0 then raise exception 'FAIL customer update'; end if;
    delete from public.storefront_category_pictures;
    get diagnostics n=row_count;
    if n<>0 then raise exception 'FAIL customer delete'; end if;
end $t$;
reset role;
select set_config('request.jwt.claims','{"sub":"a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
do $t$ declare n int; begin
    delete from public.storefront_category_pictures where category_key='synthetic sample';
    get diagnostics n=row_count;
    if n<>1 or (select count(*) from public.storefront_category_pictures)<>1 then raise exception 'FAIL category scoped deletion'; end if;
end $t$;
reset role;
select 'PASS stage category picture RLS: owner write, public read, invalid type, unauthorized write denial, category isolation' as verification;
rollback;
