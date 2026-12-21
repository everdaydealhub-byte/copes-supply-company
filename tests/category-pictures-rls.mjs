import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import path from "node:path";
const pglite = process.env.PGLITE_MODULE;
const {PGlite} = await import(pglite ? pathToFileURL(pglite).href : "@electric-sql/pglite");
const root=process.env.STORE_ROOT || ".";
const db=new PGlite();
const owner="a25a0b7b-49a6-4c0f-ab0b-0c1b415d34d4";
const customer="11111111-1111-4111-8111-111111111111";
const photo="data:image/jpeg;base64,"+"a".repeat(40);
const updated="data:image/webp;base64,"+"b".repeat(48);
const count=async()=>Number((await db.query("select count(*) from public.storefront_category_pictures")).rows[0].count);
async function identity(role,id,aal){
 await db.exec("reset role");
 await db.exec("select set_config('request.jwt.claim.sub','"+(id||"")+"',false),set_config('request.jwt.claims','"+JSON.stringify({aal})+"',false)");
 await db.exec("set role "+role);
}
try{
 await db.exec(`create role anon; create role authenticated; create schema auth;
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
 grant usage on schema auth to authenticated;`);
 await db.exec(readFileSync(path.join(root,"security/category-pictures.REVIEW.sql"),"utf8"));
 await identity("anon","","aal1");
 assert.equal(await count(),0);
 await assert.rejects(db.query("insert into storefront_category_pictures values ($1,$2)",["joint protectors",photo]),/permission denied/);
 for(const [id,aal] of [[customer,"aal1"],[customer,"aal2"],[owner,"aal1"]]){
  await identity("authenticated",id,aal);
  await assert.rejects(db.query("insert into storefront_category_pictures values ($1,$2)",["joint protectors",photo]),/row-level security/);
 }
 await identity("authenticated",owner,"aal2");
 await db.query("insert into storefront_category_pictures values ($1,$2)",["joint protectors",photo]);
 await db.query("insert into storefront_category_pictures values ($1,$2)",["chop saw blades",photo]);
 for(const [key,image] of [["Bad Category",photo],["other","data:image/svg+xml;base64,"+"a".repeat(40)],["other","data:image/jpeg;base64,"+"a".repeat(175001)]]){
  await assert.rejects(db.query("insert into storefront_category_pictures values ($1,$2)",[key,image]),/check constraint/);
 }
 await db.query("insert into storefront_category_pictures values ($1,$2) on conflict(category_key) do update set image_data=excluded.image_data",["joint protectors",updated]);
 for (const [role,id,aal] of [["anon","","aal1"],["authenticated",customer,"aal2"],["authenticated",owner,"aal1"]]){
  await identity(role,id,aal);
  assert.equal(await count(),2);
  assert.equal((await db.query("select image_data from storefront_category_pictures where category_key='joint protectors'")).rows[0].image_data,updated);
  if(role==="anon"){
   await assert.rejects(db.query("delete from storefront_category_pictures"),/permission denied/);
  } else {
   assert.equal((await db.query("update storefront_category_pictures set image_data=$1 returning category_key",[photo])).rows.length,0);
   assert.equal((await db.query("delete from storefront_category_pictures returning category_key")).rows.length,0);
  }
 }
 await identity("authenticated",owner,"aal2");
 assert.equal((await db.query("delete from storefront_category_pictures where category_key='joint protectors' returning category_key")).rows.length,1);
 assert.equal(await count(),1);
 assert.equal((await db.query("select category_key from storefront_category_pictures")).rows[0].category_key,"chop saw blades");
 console.log("PASS: public read, anonymous/customer/owner-AAL1 write denial, AAL2 create/replace/remove, size/type/key checks and category isolation");
} finally {await db.close();}
