-- Runs only inside the disposable container created by the accompanying runner.
do $$
declare
 a jsonb; b jsonb; token uuid; new_token uuid; fn regprocedure; role_name text; privilege_name text;
 id1 constant uuid := '10000000-0000-4000-8000-000000000001';
 id2 constant uuid := '10000000-0000-4000-8000-000000000002';
 id3 constant uuid := '10000000-0000-4000-8000-000000000005';
 actor1 constant uuid := '00000000-0000-4000-8000-000000000001';
 actor2 constant uuid := '00000000-0000-4000-8000-000000000002';
begin
 if not (select relrowsecurity from pg_class where oid='store_internal.staging_checkout_attempts'::regclass) then
  raise exception 'RLS not enabled';
 end if;
 foreach role_name in array array['anon','authenticated'] loop
  foreach privilege_name in array array['select','insert','update','delete'] loop
   if has_table_privilege(role_name,'store_internal.staging_checkout_attempts',privilege_name) then
    raise exception 'Unexpected % table privilege for %',privilege_name,role_name;
   end if;
  end loop;
 end loop;
 foreach fn in array array[
  'public.staging_checkout_attempt_begin(uuid,uuid,text,text,text)'::regprocedure,
  'public.staging_checkout_attempt_reserve(uuid,uuid,uuid,integer,text,boolean,text)'::regprocedure,
  'public.staging_checkout_attempt_preflight_retry(uuid,uuid)'::regprocedure,
  'public.staging_checkout_attempt_snapshot(uuid,uuid,text,integer,text)'::regprocedure,
  'public.staging_checkout_attempt_bind(uuid,text)'::regprocedure,
  'public.staging_checkout_attempt_lookup(uuid)'::regprocedure,
  'public.staging_checkout_attempt_terminal(uuid,text)'::regprocedure
 ] loop
  if has_function_privilege('anon',fn,'execute') or has_function_privilege('authenticated',fn,'execute')
     or not has_function_privilege('service_role',fn,'execute') then
   raise exception 'Incorrect function privileges: %',fn;
  end if;
 end loop;

 a:=public.staging_checkout_attempt_begin(id1,actor1,'guest','fixture-policy','en');
 if a->>'id'<>id1::text or (a->>'created')::boolean is not true then raise exception 'Initial claim failed'; end if;
 token:=(a->>'preflight_token')::uuid;
 b:=public.staging_checkout_attempt_begin(id2,actor1,'guest','fixture-policy','en');
 if b->>'id'<>id1::text or (b->>'created')::boolean is not false then raise exception 'Retry did not reuse attempt'; end if;
 begin
  perform public.staging_checkout_attempt_begin(id2,actor1,'account','fixture-policy','en');
  raise exception 'Mode mismatch accepted';
 exception when raise_exception then
  if sqlerrm<>'Another mode requires reconciliation' then raise; end if;
 end;
 begin
  perform public.staging_checkout_attempt_begin(id2,'00000000-0000-4000-8000-000000000004','guest','fixture-policy','en');
  raise exception 'Unverified user accepted';
 exception when raise_exception then
  if sqlerrm<>'Invalid staging attempt' then raise; end if;
 end;
 if not public.staging_checkout_attempt_preflight_retry(id1,token) then raise exception 'Safe reset failed'; end if;
 b:=public.staging_checkout_attempt_begin(id1,actor1,'guest','fixture-policy','en');
 new_token:=(b->>'preflight_token')::uuid;
 if (b->>'created')::boolean is not true or new_token=token then raise exception 'Retry token was not renewed'; end if;
 if public.staging_checkout_attempt_preflight_retry(id1,token) then raise exception 'Stale token reset active claim'; end if;
 if public.staging_checkout_attempt_snapshot(id1,token,repeat('b',32),999,'stale') then raise exception 'Stale token saved snapshot'; end if;
 if public.staging_checkout_attempt_snapshot(id1,null,repeat('b',32),999,'null-token') then raise exception 'Null token saved snapshot'; end if;
 if not public.staging_checkout_attempt_snapshot(id1,new_token,repeat('a',32),656,'fixture-parameters') then raise exception 'Snapshot failed'; end if;
 if public.staging_checkout_attempt_preflight_retry(id1,new_token) then raise exception 'Snapshot attempt was reset'; end if;
 if public.staging_checkout_attempt_snapshot(id1,new_token,repeat('b',32),999,'replacement') then raise exception 'Snapshot changed'; end if;
 if not exists(select 1 from store_internal.staging_checkout_attempts
   where id=id1 and shipping_rate_id=repeat('a',32) and shipping_cents=656 and checkout_params='fixture-parameters') then
  raise exception 'Original checkout parameters not preserved';
 end if;
 insert into store_internal.staging_orders values(id1,'pending',null);
 insert into store_internal.staging_test_holds values(id1,'reserved',null);
 if not public.staging_checkout_attempt_bind(id1,'cs_test_fixture_1') then raise exception 'Bind failed'; end if;
 if public.staging_checkout_attempt_terminal(id1,'cs_test_fixture_1') then raise exception 'Pending order terminal'; end if;
 update store_internal.staging_orders set status='paid' where id=id1;
 update store_internal.staging_test_holds set state='deducted' where order_id=id1;
 if not public.staging_checkout_attempt_terminal(id1,'cs_test_fixture_1') then raise exception 'Paid order not terminal'; end if;
 b:=public.staging_checkout_attempt_begin(id2,actor1,'account','fixture-policy','en');
 if b->>'id'<>id2::text or (b->>'created')::boolean is not true then raise exception 'New attempt after payment failed'; end if;
 if not exists(select 1 from store_internal.staging_orders where id=id1 and status='paid' and stripe_test_session_id='cs_test_fixture_1')
    or not exists(select 1 from store_internal.staging_test_holds where order_id=id1 and state='deducted') then
  raise exception 'Paid history changed';
 end if;
 token:=(b->>'preflight_token')::uuid;
 begin
  perform public.staging_checkout_attempt_reserve(id2,token,null,700,'fixture-policy',true,'en');
  raise exception 'Account reservation accepted guest identity';
 exception when raise_exception then
  if sqlerrm<>'Checkout claim requires reconciliation' then raise; end if;
 end;
 perform public.staging_checkout_attempt_reserve(id2,token,actor1,700,'fixture-policy',true,'en');
 if not public.staging_checkout_attempt_snapshot(id2,token,repeat('b',32),700,'fixture-account') then raise exception 'Account snapshot failed'; end if;
 begin
  perform public.staging_checkout_attempt_bind(id2,'cs_test_fixture_1');
  raise exception 'Duplicate session accepted';
 exception when unique_violation then null;
 end;
 if not public.staging_checkout_attempt_bind(id2,'cs_test_fixture_2') then raise exception 'Account bind failed'; end if;
 update store_internal.staging_orders set status='expired' where id=id2;
 if public.staging_checkout_attempt_terminal(id2,'cs_test_fixture_2') then raise exception 'Expired hold not released'; end if;
 update store_internal.staging_test_holds set state='released' where order_id=id2;
 if not public.staging_checkout_attempt_terminal(id2,'cs_test_fixture_2') then raise exception 'Expired order not terminal'; end if;
 a:=public.staging_checkout_attempt_begin(id3,actor1,'guest','fixture-policy','en');
 if a->>'id'<>id3::text or (a->>'created')::boolean is not true then raise exception 'New attempt after expiry failed'; end if;
 if not public.staging_checkout_attempt_snapshot(id3,(a->>'preflight_token')::uuid,repeat('c',32),800,'fixture-refund') then raise exception 'Refund snapshot failed'; end if;
 insert into store_internal.staging_orders values(id3,'pending',null);
 insert into store_internal.staging_test_holds values(id3,'reserved',null);
 if not public.staging_checkout_attempt_bind(id3,'cs_test_fixture_3') then raise exception 'Refund bind failed'; end if;
 update store_internal.staging_orders set status='refunded' where id=id3;
 update store_internal.staging_test_holds set state='deducted' where order_id=id3;
 if not public.staging_checkout_attempt_terminal(id3,'cs_test_fixture_3') then raise exception 'Refunded order not terminal'; end if;

 -- A live claim stays blocked; a stale claim with an order or hold is ambiguous.
 a:=public.staging_checkout_attempt_begin('10000000-0000-4000-8000-000000000003',actor2,'guest','fixture-policy','en');
 b:=public.staging_checkout_attempt_begin('10000000-0000-4000-8000-000000000004',actor2,'guest','fixture-policy','en');
 if b->>'id'<>a->>'id' or (b->>'created')::boolean is not false or b->>'state'<>'creating' then
  raise exception 'Interrupted preflight unexpectedly restarted';
 end if;
 token:=(a->>'preflight_token')::uuid;
 if not public.staging_checkout_attempt_preflight_retry((a->>'id')::uuid,token) then raise exception 'Retryable setup failed'; end if;
 insert into store_internal.staging_orders values((a->>'id')::uuid,'pending',null);
 b:=public.staging_checkout_attempt_begin((a->>'id')::uuid,actor2,'guest','fixture-policy','en');
 if (b->>'created')::boolean is not false or b->>'state'<>'retryable' then raise exception 'Retryable order reclaimed'; end if;
 delete from store_internal.staging_orders where id=(a->>'id')::uuid;
 insert into store_internal.staging_test_holds values((a->>'id')::uuid,'reserved',null);
 b:=public.staging_checkout_attempt_begin((a->>'id')::uuid,actor2,'guest','fixture-policy','en');
 if (b->>'created')::boolean is not false or b->>'state'<>'retryable' then raise exception 'Retryable hold reclaimed'; end if;
 delete from store_internal.staging_test_holds where order_id=(a->>'id')::uuid;
 update store_internal.staging_checkout_attempts set checkout_params='ambiguous' where id=(a->>'id')::uuid;
 b:=public.staging_checkout_attempt_begin((a->>'id')::uuid,actor2,'guest','fixture-policy','en');
 if (b->>'created')::boolean is not false or b->>'state'<>'retryable' then raise exception 'Retryable snapshot reclaimed'; end if;
 update store_internal.staging_checkout_attempts set checkout_params=null,stripe_session_id='cs_test_ambiguous' where id=(a->>'id')::uuid;
 b:=public.staging_checkout_attempt_begin((a->>'id')::uuid,actor2,'guest','fixture-policy','en');
 if (b->>'created')::boolean is not false or b->>'state'<>'retryable' then raise exception 'Retryable session reclaimed'; end if;
 update store_internal.staging_checkout_attempts set stripe_session_id=null where id=(a->>'id')::uuid;
 if (select preflight_token from store_internal.staging_checkout_attempts where id=(a->>'id')::uuid) is distinct from token then
  raise exception 'Ambiguous retryable token changed';
 end if;
 b:=public.staging_checkout_attempt_begin((a->>'id')::uuid,actor2,'guest','fixture-policy','en');
 new_token:=(b->>'preflight_token')::uuid;
 if (b->>'created')::boolean is not true or new_token is null or new_token=token then raise exception 'Clean retryable claim did not resume'; end if;
 token:=new_token;
 update store_internal.staging_checkout_attempts set claim_started_at=clock_timestamp()-interval '3 minutes' where id=(a->>'id')::uuid;
 insert into store_internal.staging_orders values((a->>'id')::uuid,'pending',null);
 if public.staging_checkout_attempt_preflight_retry((a->>'id')::uuid,token) then raise exception 'Existing order reset'; end if;
 b:=public.staging_checkout_attempt_begin((a->>'id')::uuid,actor2,'guest','fixture-policy','en');
 if (b->>'created')::boolean is not false then raise exception 'Existing order reclaimed'; end if;
 delete from store_internal.staging_orders where id=(a->>'id')::uuid;
 insert into store_internal.staging_test_holds values((a->>'id')::uuid,'reserved',null);
 if public.staging_checkout_attempt_preflight_retry((a->>'id')::uuid,token) then raise exception 'Existing hold reset'; end if;
 b:=public.staging_checkout_attempt_begin((a->>'id')::uuid,actor2,'guest','fixture-policy','en');
 if (b->>'created')::boolean is not false then raise exception 'Existing hold reclaimed'; end if;
 delete from store_internal.staging_test_holds where order_id=(a->>'id')::uuid;
 update store_internal.staging_checkout_attempts set checkout_params='ambiguous' where id=(a->>'id')::uuid;
 b:=public.staging_checkout_attempt_begin((a->>'id')::uuid,actor2,'guest','fixture-policy','en');
 if (b->>'created')::boolean is not false then raise exception 'Snapshot reclaimed'; end if;
 update store_internal.staging_checkout_attempts set checkout_params=null,stripe_session_id='cs_test_ambiguous' where id=(a->>'id')::uuid;
 b:=public.staging_checkout_attempt_begin((a->>'id')::uuid,actor2,'guest','fixture-policy','en');
 if (b->>'created')::boolean is not false then raise exception 'Session reclaimed'; end if;
 update store_internal.staging_checkout_attempts set stripe_session_id=null where id=(a->>'id')::uuid;
 b:=public.staging_checkout_attempt_begin((a->>'id')::uuid,actor2,'guest','fixture-policy','en');
 new_token:=(b->>'preflight_token')::uuid;
 if (b->>'created')::boolean is not true or new_token is null or new_token=token then raise exception 'Stale claim not fenced'; end if;
 if public.staging_checkout_attempt_snapshot((a->>'id')::uuid,token,repeat('b',32),999,'stale') then
  raise exception 'Expired claim saved snapshot';
 end if;
 if (select checkout_params from store_internal.staging_checkout_attempts where id=(a->>'id')::uuid) is not null then
  raise exception 'Expired claim modified snapshot';
 end if;
 begin
  perform public.staging_checkout_attempt_reserve((a->>'id')::uuid,token,null,656,'fixture-policy',true,'en');
  raise exception 'Stale claim reserved';
 exception when raise_exception then
  if sqlerrm<>'Checkout claim requires reconciliation' then raise; end if;
 end;
 -- A crash in recovery also expires; the superseded recovery token must fail.
 token:=new_token;
 update store_internal.staging_checkout_attempts set claim_started_at=clock_timestamp()-interval '3 minutes' where id=(a->>'id')::uuid;
 b:=public.staging_checkout_attempt_begin((a->>'id')::uuid,actor2,'guest','fixture-policy','en');
 new_token:=(b->>'preflight_token')::uuid;
 if (b->>'created')::boolean is not true or new_token is null or new_token=token then raise exception 'Recovery claim not renewed'; end if;
 begin
  perform public.staging_checkout_attempt_reserve((a->>'id')::uuid,token,null,656,'fixture-policy',true,'en');
  raise exception 'Stale recovery reserved';
 exception when raise_exception then
  if sqlerrm<>'Checkout claim requires reconciliation' then raise; end if;
 end;
 begin
  perform public.staging_checkout_attempt_reserve((a->>'id')::uuid,new_token,actor2,656,'fixture-policy',true,'en');
  raise exception 'Guest reservation accepted account identity';
 exception when raise_exception then
  if sqlerrm<>'Checkout claim requires reconciliation' then raise; end if;
 end;
 perform public.staging_checkout_attempt_reserve((a->>'id')::uuid,new_token,null,656,'fixture-policy',true,'en');
 begin
  perform public.staging_checkout_attempt_reserve((a->>'id')::uuid,new_token,null,656,'fixture-policy',true,'en');
  raise exception 'Duplicate reservation accepted';
 exception when raise_exception then
  if sqlerrm<>'Checkout claim requires reconciliation' then raise; end if;
 end;
 update store_internal.staging_checkout_attempts set claim_started_at=clock_timestamp()-interval '3 minutes' where id=(a->>'id')::uuid;
 b:=public.staging_checkout_attempt_begin((a->>'id')::uuid,actor2,'guest','fixture-policy','en');
 if (b->>'created')::boolean is not false then raise exception 'Reserved claim was reclaimed'; end if;
end $$;

-- Exercise privileges, not merely grant metadata.
set role service_role;
select public.staging_checkout_attempt_lookup('10000000-0000-4000-8000-000000000001');
reset role;
set role anon;
do $$
begin
 begin
  perform public.staging_checkout_attempt_lookup('10000000-0000-4000-8000-000000000001');
  raise exception 'Anonymous execution unexpectedly succeeded';
 exception when insufficient_privilege then null;
 end;
end $$;
reset role;
set role authenticated;
do $$
begin
 begin
  perform public.staging_checkout_attempt_preflight_retry('10000000-0000-4000-8000-000000000001',gen_random_uuid());
  raise exception 'Authenticated reset unexpectedly succeeded';
 exception when insufficient_privilege then null;
 end;
end $$;
reset role;
