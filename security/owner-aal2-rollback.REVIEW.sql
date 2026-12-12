-- Emergency rollback for the separately approved owner AAL2 RLS policy.
begin;
do $$
declare target record;
begin
  for target in select tablename from pg_policies
                where schemaname='public' and policyname='Owner session requires MFA' loop
    execute format('drop policy "Owner session requires MFA" on public.%I', target.tablename);
  end loop;
end $$;
commit;
