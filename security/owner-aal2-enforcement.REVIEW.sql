-- SEPARATE APPROVAL REQUIRED. This file is outside the migration directory by design.
-- Apply only after owner recovery and every owner-only server entry point is verified.
begin;
do $$
declare
  target record;
  owner_id constant uuid := 'a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4';
  predicate text := format(
    '((select auth.uid()) is distinct from %L::uuid or coalesce((select auth.jwt()->>''aal''),'''') = ''aal2'')',
    owner_id
  );
begin
  if (select count(*) from auth.mfa_factors
      where user_id=owner_id and status='verified' and factor_type='totp') < 1 then
    raise exception 'A verified owner authenticator is required before enforcement';
  end if;
  for target in select tablename from pg_tables where schemaname='public' and rowsecurity loop
    execute format('create policy "Owner session requires MFA" on public.%I as restrictive for all to authenticated using (%s) with check (%s)',
                   target.tablename, predicate, predicate);
  end loop;
end $$;
commit;
