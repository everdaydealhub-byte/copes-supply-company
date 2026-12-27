-- Run after deployed staging dashboard migration, rollback only.
begin;
do $$
declare u uuid; s uuid; fixture uuid:=gen_random_uuid(); n integer; original integer; newqty integer; denied boolean;
begin
 select o.user_id,x.id into u,s from store_internal.staging_owner_access o join auth.sessions x on x.user_id=o.user_id where (x.not_after is null or x.not_after>now()) limit 1;
 if u is null then raise exception 'Mapped owner session required';end if;
 if has_function_privilege('anon','public.staging_owner_orders()','execute') or has_function_privilege('anon','public.staging_owner_set_shared_stock(integer,integer)','execute') or has_table_privilege('anon','public.products','insert') or has_table_privilege('authenticated','public.products','delete') then raise exception 'Unexpected grant';end if;
 perform set_config('request.jwt.claims',json_build_object('sub',u,'aal','aal1','session_id',s,'role','authenticated')::text,true);
 execute 'set local role authenticated';
 denied:=false;
 begin insert into public.products(id,sku,name,category,description,price,active) values(fixture,'fixture-owner-dashboard-20261226','Fixture','test','synthetic',5,false); exception when insufficient_privilege then denied:=true;end;
 if not denied then raise exception 'AAL1 insert allowed';end if;
 denied:=false;begin perform public.staging_owner_shared_stock();exception when insufficient_privilege then denied:=true;end;if not denied then raise exception 'AAL1 stock allowed';end if;
 denied:=false;begin perform public.staging_owner_orders();exception when insufficient_privilege then denied:=true;end;if not denied then raise exception 'AAL1 orders allowed';end if;
 execute 'reset role';
 perform set_config('request.jwt.claims',json_build_object('sub',u,'aal','aal2','session_id',s,'role','authenticated')::text,true);
 execute 'set local role authenticated';
 insert into public.products(id,sku,name,category,description,price,active,stock_quantity) values(fixture,'fixture-owner-dashboard-20261226','Fixture','test','synthetic',5,false,2);
 update public.products set price=6,stock_quantity=3 where id=fixture and stock_quantity=2;
 if not found then raise exception 'Owner product update failed';end if;
 select count(*) into n from public.products where id=fixture and price=6 and stock_quantity=3;if n<>1 then raise exception 'Owner product read failed';end if;
 select on_hand into strict original from public.staging_owner_shared_stock();
 newqty:=public.staging_owner_set_shared_stock(original,original+1);
 if newqty<>original+1 then raise exception 'Stock update failed';end if;
 denied:=false;begin perform public.staging_owner_set_shared_stock(original,original+2);exception when others then denied:=true;end;if not denied then raise exception 'Stale stock write allowed';end if;
 if not exists(select 1 from public.staging_owner_orders() where status='paid') then raise exception 'Owner orders unavailable';end if;
 insert into public.shipping_boxes(id,name,length_in,width_in,height_in,empty_oz,protector_capacity,max_packed_oz) values(fixture,'Fixture box',10,10,10,1,100,50);
 update public.shipping_boxes set name='Fixture box updated' where id=fixture;
 if not found then raise exception 'Owner shipping box update failed';end if;
 execute 'reset role';
 perform set_config('request.jwt.claims',json_build_object('sub',u,'aal','aal2','session_id',gen_random_uuid(),'role','authenticated')::text,true);
 execute 'set local role authenticated';
 update public.products set price=7 where id=fixture;
 if found then raise exception 'Stale session product update allowed';end if;
 denied:=false;begin perform public.staging_owner_orders();exception when insufficient_privilege then denied:=true;end;if not denied then raise exception 'Stale session orders allowed';end if;
 execute 'reset role';
end $$;
rollback;
