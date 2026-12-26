
do $$
declare actor1 uuid:=gen_random_uuid(); actor2 uuid:=gen_random_uuid(); id1 uuid:=gen_random_uuid(); id2 uuid:=gen_random_uuid();
 q1 uuid:=gen_random_uuid(); q2 uuid:=gen_random_uuid(); q3 uuid:=gen_random_uuid(); rate_id text:=gen_random_uuid()::text;
 attempt jsonb; token1 uuid; token2 uuid; v_policy text; items1 jsonb; items2 jsonb; rates jsonb; before_stock integer; result jsonb;
 n integer; failed boolean; blade text:='fixture-stage-mixed-blade-20261226'; pack text:='fixture-stage-mixed-jp-20261226';
begin
 select version into strict v_policy from store_internal.staging_policy_versions where active;
 select on_hand_pieces into strict before_stock from store_internal.staging_test_stock where sku='jp-100';
 if before_stock<200 then raise exception 'Fixture requires at least 200 synthetic pieces'; end if;
 insert into auth.users(id,aud,role,email,email_confirmed_at,created_at,updated_at)
 values(actor1,'authenticated','authenticated','fixture-mixed-guest-20261226@example.invalid',now(),now(),now()),
 (actor2,'authenticated','authenticated','fixture-mixed-account-20261226@example.invalid',now(),now(),now());
 insert into public.staging_customer_access values(actor1),(actor2);
 insert into public.products(id,sku,name,category,description,price,active,out_of_stock,created_at,stock_quantity)
 values(gen_random_uuid(),blade,'Fixture blade','saw blade','synthetic',9.99,true,false,now(),3),
 (gen_random_uuid(),pack,'Fixture Joint Protectors 100 pack','joint protectors','synthetic',12.99,true,false,now(),0);
 items1:=jsonb_build_array(jsonb_build_object('sku',pack,'quantity',1,'pieces_per_pack',100,'unit_cents',1299),jsonb_build_object('sku',blade,'quantity',2,'pieces_per_pack',0,'unit_cents',999));
 items2:=jsonb_build_array(jsonb_build_object('sku',pack,'quantity',1,'pieces_per_pack',100,'unit_cents',1299),jsonb_build_object('sku',blade,'quantity',1,'pieces_per_pack',0,'unit_cents',999));
 rates:=jsonb_build_array(jsonb_build_object('rate_id',rate_id,'cents',656,'carrier','USPS','service','Ground','parcel_rates',jsonb_build_array(jsonb_build_object('id',repeat('a',32),'cents',656))));
 perform public.staging_mixed_save_quote(q1,actor1,'fixture1','{"country":"US"}',items1,'[{}]',rates);
 perform public.staging_mixed_save_quote(q2,actor2,'fixture2','{"country":"US"}',items1,'[{}]',rates);
 perform public.staging_mixed_save_quote(q3,actor2,'fixture3','{"country":"US"}',items2,'[{}]',rates);
 attempt:=public.staging_checkout_attempt_begin(id1,actor1,'guest',v_policy,'en');token1:=(attempt->>'preflight_token')::uuid;
 attempt:=public.staging_checkout_attempt_begin(id2,actor2,'account',v_policy,'en');token2:=(attempt->>'preflight_token')::uuid;
 failed:=false;begin perform public.staging_mixed_reserve(id1,gen_random_uuid(),null,q1,'fixture1',rate_id,v_policy,true,'en'); exception when others then failed:=true;end;
 if not failed then raise exception 'Wrong token reserved';end if;
 failed:=false;begin perform public.staging_mixed_reserve(id1,token1,null,q2,'fixture2',rate_id,v_policy,true,'en'); exception when others then failed:=true;end;
 if not failed then raise exception 'Another invited user could use a quote';end if;
 result:=public.staging_mixed_reserve(id1,token1,null,q1,'fixture1',rate_id,v_policy,true,'en');
 if (result->>'subtotal_cents')::integer<>3297 then raise exception 'Guest subtotal incorrect';end if;
 failed:=false;begin perform public.staging_mixed_reserve(id2,token2,actor2,q2,'fixture2',rate_id,v_policy,true,'en'); exception when others then failed:=true;end;
 if not failed then raise exception 'Concurrent pending hold oversold individual stock';end if;
 result:=public.staging_mixed_reserve(id2,token2,actor2,q3,'fixture3',rate_id,v_policy,true,'en');
 if (result->>'subtotal_cents')::integer<>2298 then raise exception 'Account subtotal incorrect';end if;
 failed:=false;begin update public.products set stock_quantity=2 where sku=blade; exception when others then failed:=true;end;
 if not failed then raise exception 'Owner could reduce stock below pending holds';end if;
 if public.staging_mixed_snapshot(id1,token1,rate_id,655,'fixture_wrong') then raise exception 'Mismatched shipping snapshot accepted';end if;
 if not public.staging_mixed_snapshot(id1,token1,rate_id,656,'fixture_guest') then raise exception 'Guest snapshot failed';end if;
 if not public.staging_mixed_snapshot(id2,token2,rate_id,656,'fixture_account') then raise exception 'Account snapshot failed';end if;
 result:=public.staging_mixed_payment_context(id1);
 if result->>'order_id' is distinct from id1::text or result->>'quote_id' is distinct from q1::text
 or result->>'checkout_params' is distinct from 'fixture_guest' or result->'rate'->>'rate_id' is distinct from rate_id
 or (result->>'subtotal_cents')::integer is distinct from 3297 or (result->>'shipping_cents')::integer is distinct from 656
 or jsonb_array_length(result->'items') is distinct from 2 or result->>'hold_state' is distinct from 'reserved'
 then raise exception 'Mixed payment context does not match saved checkout'; end if;
 if has_function_privilege('anon','public.staging_mixed_payment_context(uuid)','execute') or has_function_privilege('authenticated','public.staging_mixed_payment_context(uuid)','execute') or not has_function_privilege('service_role','public.staging_mixed_payment_context(uuid)','execute') then raise exception 'Mixed payment context has incorrect grants'; end if;
 perform public.staging_auto_mail_enable(id1);perform public.staging_auto_mail_enable(id2);
 perform public.staging_checkout_attempt_bind(id1,'cs_test_fixture_mixed_20261226_1');
 perform public.staging_checkout_attempt_bind(id2,'cs_test_fixture_mixed_20261226_2');
 failed:=false;begin perform public.staging_test_apply_event('evt_fixture_mixed_legacy_20261226',id1,'cs_test_fixture_mixed_20261226_1','paid',3953); exception when others then failed:=true;end;
 if not failed then raise exception 'Legacy worker settled mixed order';end if;
 if public.staging_mixed_apply_event('evt_fixture_mixed_20261226_1',id1,'cs_test_fixture_mixed_20261226_1','paid',3297,656,123)<>'paid' then raise exception 'Paid settlement failed';end if;
 if public.staging_mixed_apply_event('evt_fixture_mixed_20261226_1',id1,'cs_test_fixture_mixed_20261226_1','paid',3297,656,123)<>'duplicate' then raise exception 'Duplicate settlement failed';end if;
 if public.staging_mixed_apply_event('evt_fixture_mixed_20261226_1b',id1,'cs_test_fixture_mixed_20261226_1','paid',3297,656,123)<>'already settled' then raise exception 'Semantic duplicate failed';end if;
 if public.staging_mixed_apply_event('evt_fixture_mixed_20261226_2',id2,'cs_test_fixture_mixed_20261226_2','expired',2298,656,100)<>'expired' then raise exception 'Expiry failed';end if;
 if (select on_hand_pieces from store_internal.staging_test_stock where sku='jp-100')<>before_stock-100
 or (select stock_quantity from public.products where sku=blade)<>1 then raise exception 'Incorrect stock settlement';end if;
 select count(*) into n from store_internal.staging_auto_mail_outbox where order_id=id1 and kind in ('confirmation','receipt');
 if n<>2 then raise exception 'Guest confirmation/receipt outbox missing';end if;
 if exists(select 1 from public.customer_order_summaries where order_id=id1) then raise exception 'Guest order linked to account';end if;
 if not exists(select 1 from public.customer_order_summaries where order_id=id2 and user_id=actor2 and status='expired') then raise exception 'Account projection missing';end if;
 if not public.staging_checkout_attempt_terminal(id1,'cs_test_fixture_mixed_20261226_1') or not public.staging_checkout_attempt_terminal(id2,'cs_test_fixture_mixed_20261226_2') then raise exception 'Terminal claim failed';end if;
 if has_function_privilege('anon','public.staging_mixed_reserve(uuid,uuid,uuid,uuid,text,text,text,boolean,text)','execute') or has_function_privilege('authenticated','public.staging_mixed_apply_event(text,uuid,text,text,integer,integer,integer)','execute') then raise exception 'Public RPC privilege leak';end if;
end $$;
do $$ begin
 if has_function_privilege('service_role','public.staging_test_reserve(uuid,uuid,integer,text,boolean,text)','execute')
 or has_function_privilege('service_role','public.staging_test_bind(uuid,text)','execute')
 or not has_function_privilege('service_role','public.staging_checkout_attempt_reserve(uuid,uuid,uuid,integer,text,boolean,text)','execute')
 then raise exception 'Legacy reservation/bind fence failed'; end if;
end $$;
set constraints all immediate;
