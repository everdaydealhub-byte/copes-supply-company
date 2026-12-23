import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const root=process.env.STORE_ROOT||'.';
const trackedFiles=[
 'security/live-accounts-policy.APPLIED.sql',
 'security/live-accounts-policy.REVIEW.sql',
 'supabase/migrations/20261208231248_owner_catalog_orders_and_reviews.sql'
];
let trackedSource='';
for(const file of trackedFiles){
 try{trackedSource+='\n'+await fs.readFile(path.join(root,file),'utf8');}
 catch(error){if(error.code!=='ENOENT')throw error;}
}
const reference=await fs.readFile(path.join(root,'security/live-production-db-reference-2026-12-23.sql'),'utf8');
const failures=[];
function check(name,condition){
 if(condition)console.log('PASS '+name);
 else failures.push(name);
}

const functions=[
 {name:'finish_live_order',signature:'p_id uuid, p_session text, p_intent text, p_tax integer, p_email text, p_shipping jsonb, p_review boolean',returns:'boolean'},
 {name:'live_transactional_mail_claim',signature:'p_order uuid',returns:'jsonb'},
 {name:'live_transactional_mail_finish',signature:'p_order uuid, p_kind text, p_claim uuid, p_provider uuid, p_error text',returns:'boolean'}
];
function referenceSection(name){
 const start=reference.indexOf('-- '+name+'\n');
 if(start<0)return '';
 const marker='-- END REFERENCE DEFINITION';
 const end=reference.indexOf(marker,start);
 return reference.slice(start,end<0?undefined:end+marker.length);
}
function sqlDefinition(section){
 const start=section.indexOf('-- BEGIN REFERENCE DEFINITION (DO NOT RUN)');
 const end=section.indexOf('-- END REFERENCE DEFINITION');
 return start<0?'':section.slice(start,end<0?undefined:end);
}

for(const {name,signature,returns} of functions){
 const section=referenceSection(name);
 const definitionText=sqlDefinition(section);
 const escapedName=name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 const definition=new RegExp('\\bcreate\\s+or\\s+replace\\s+function\\s+public\\.'+escapedName+'\\s*\\(\\s*'+signature.replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/, /g,'\\s*,\\s*')+'\\s*\\)\\s*returns\\s+'+returns,'i');
 check(name+' has the exact production signature and return type in the reference snapshot',definition.test(definitionText));
 check(name+' is SECURITY INVOKER with an empty search_path',/-- SECURITY DEFINER:\s*false/i.test(section)&&/SET\s+search_path\s+TO\s+''/i.test(definitionText)&&!/\bSECURITY\s+DEFINER\b/i.test(definitionText));
 check(name+' execution is restricted to service_role',[
  /-- Effective EXECUTE:\s*PUBLIC=false/i,
  /-- Effective EXECUTE:[^\n]*\banon=false/i,
  /-- Effective EXECUTE:[^\n]*\bauthenticated=false/i,
  /-- Effective EXECUTE:[^\n]*\bservice_role=true/i
 ].every(pattern=>pattern.test(section)));
}
const requiredKinds=['customer_confirmation','owner_push','customer_delivery','customer_review','customer_cancel','customer_refund','customer_receipt','customer_label','customer_shipment','customer_transit'];
const constraint=reference.match(/-- Exact pg_get_constraintdef:\s*CHECK\s*\(\(kind\s*=\s*ANY\s*\(ARRAY\[(.*?)\]\)\)\)/i)?.[1]||'';
const documentedKinds=[...constraint.matchAll(/'([^']+)'::text/g)].map(([,kind])=>kind);
const missingKinds=requiredKinds.filter(kind=>!documentedKinds.includes(kind));
const unexpectedKinds=documentedKinds.filter(kind=>!requiredKinds.includes(kind));
check('production notification queue constraint contains all ten required categories exactly',missingKinds.length===0&&unexpectedKinds.length===0&&documentedKinds.length===requiredKinds.length);
if(missingKinds.length)console.error('Missing queue kinds: '+missingKinds.join(', '));
if(unexpectedKinds.length)console.error('Unexpected queue kinds: '+unexpectedKinds.join(', '));

const accountOrder=trackedSource.match(/create\s+function\s+public\.start_live_customer_order\s*\(([^)]*)\)/i)?.[1]||'';
check('customer-order RPC accepts a nullable p_customer_id UUID',/p_customer_id\s+uuid/i.test(accountOrder));
assert.match(await fs.readFile(path.join(root,'supabase/functions/live-cart-checkout/index.ts'),'utf8'),/rpc\/start_live_customer_order/);

if(failures.length){
 for(const failure of failures)console.error('FAIL '+failure);
 console.error(failures.length+' database contract checks failed');
 process.exitCode=1;
}else{
 console.log('All PR 8 database contracts are present in tracked SQL and the reference snapshot.');
}
