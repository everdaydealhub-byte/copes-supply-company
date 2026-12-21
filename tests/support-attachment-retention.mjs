import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
const {PGlite}=await import(process.env.PGLITE_MODULE?pathToFileURL(process.env.PGLITE_MODULE).href:'@electric-sql/pglite');
const db=new PGlite();
const owner='a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4',customer='11111111-1111-4111-8111-111111111111';
const ids=Array.from({length:5},(_,i)=>`22222222-2222-4222-8222-22222222222${i}`);
const settings='public.store_support_attachment_policy',holds='public.store_support_attachment_holds';
const images='["synthetic-photo"]';
const query=async(s,p)=> (await db.query(s,p)).rows;
async function as(role,id='',aal='aal1'){
 await db.exec('reset role');await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:id,aal,role})]);await db.exec('set role '+role);
}
try{
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema store_internal;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claims',true)::jsonb->>'sub','')::uuid$$;
 create function auth.jwt() returns jsonb language sql stable as $$select current_setting('request.jwt.claims',true)::jsonb$$;
 grant usage on schema auth to authenticated;
 create table public.store_support_requests(id uuid primary key,body text not null,photos jsonb not null,reply_photos jsonb not null,created_at timestamptz not null);
 create table public.store_support_followups(id uuid primary key,request_id uuid not null references public.store_support_requests(id),body text not null,photos jsonb not null,created_at timestamptz not null, constraint store_support_followups_check check(char_length(body)>0 or photos<>'[]'::jsonb));
 create table public.unrelated_store_records(id int primary key,photos jsonb);insert into public.unrelated_store_records values(1,'["invoice","category","product"]');`);
 const root=process.env.STORE_ROOT||'work/stage3-attachments';
 await db.exec(readFileSync(path.join(root,'security/support-attachment-retention.REVIEW.sql'),'utf8'));
 for(let i=0;i<5;i++){
   await db.query(`insert into public.store_support_requests values ($1,$2,$3::jsonb,$4::jsonb,now()-make_interval(days=>$5))`,[ids[i],'message '+i,images,'["owner-reply"]',[8,6,31,15,31][i]]);
   await db.query(`insert into public.store_support_followups(id,request_id,body,photos,created_at) values ($1,$1,$2,$3::jsonb,now()-make_interval(days=>$4))`,[ids[i],i===0?'':'followup '+i,images,[8,6,31,15,31][i]]);
 }
 await as('anon');assert.equal((await query(`select retention_days from ${settings}`))[0].retention_days,7);
 await assert.rejects(query(`select * from ${holds}`),/permission denied/);await assert.rejects(query(`update ${settings} set retention_days=14`),/permission denied/);
 for(const [id,aal] of [[customer,'aal1'],[customer,'aal2'],[owner,'aal1']]){
   await as('authenticated',id,aal);assert.equal((await query(`update ${settings} set retention_days=14 returning retention_days`)).length,0);
   await assert.rejects(query(`insert into ${holds}(request_id) values ($1)`,[ids[2]]),/row-level security/);
   await assert.rejects(query('select store_internal.expire_customer_support_attachments()'),/permission denied/);
 }
 await as('authenticated',owner,'aal2');await query(`insert into ${holds}(request_id) values ($1)`,[ids[2]]);
 await assert.rejects(query(`update ${settings} set retention_days=3`),/check constraint/);
 assert.equal((await query(`update ${settings} set retention_days=30 returning retention_days`))[0].retention_days,30);
 await db.exec('reset role');
 const cleanup=async()=> (await query('select store_internal.expire_customer_support_attachments() as result'))[0].result;
 assert.deepEqual(await cleanup(),{requests:1,followups:1});
 await as('authenticated',owner,'aal2');await query(`update ${settings} set retention_days=14`);await db.exec('reset role');
 assert.deepEqual(await cleanup(),{requests:1,followups:1});
 await as('authenticated',owner,'aal2');await query(`update ${settings} set retention_days=7`);await db.exec('reset role');
 assert.deepEqual(await cleanup(),{requests:1,followups:1});
 assert.deepEqual(await cleanup(),{requests:0,followups:0});
 let messages=await query('select id,body,photos,reply_photos,expired_photo_count,attachments_expired_at from public.store_support_requests order by id');
 assert.equal(messages.length,5);for(let i=0;i<5;i++){assert.equal(messages[i].body,'message '+i);assert.deepEqual(messages[i].reply_photos,['owner-reply']);}
 assert.equal(messages[0].expired_photo_count,1);assert.ok(messages[0].attachments_expired_at);assert.deepEqual(messages[1].photos,['synthetic-photo']);assert.deepEqual(messages[2].photos,['synthetic-photo']);
 const followup=(await query('select body,photos,expired_photo_count from public.store_support_followups where id=$1',[ids[0]]))[0];assert.deepEqual(followup,{body:'',photos:[],expired_photo_count:1});
 assert.deepEqual((await query('select photos from public.unrelated_store_records'))[0].photos,['invoice','category','product']);
 await as('authenticated',owner,'aal2');await query(`delete from ${holds} where request_id=$1`,[ids[2]]);await db.exec('reset role');assert.deepEqual(await cleanup(),{requests:1,followups:1});
 assert.equal((await query('select count(*)::int as n from public.store_support_followups'))[0].n,5);
 console.log('PASS: 7/14/30 day cutoffs, holds/release, empty photo-only conversation retained, owner reply/other records preserved, repeat cleanup safe, anon/customer/owner-AAL1 denied.');
}finally{await db.close();}
