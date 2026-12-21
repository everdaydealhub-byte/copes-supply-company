(() => {
  'use strict';
  const url='https://bclnypsfhfmsgyoapjxt.supabase.co',key='sb_publishable_kvHjU96LE7FzquLXnT2qeQ_z4-B8HXA';
  const storageKey='copes-staging-customer-auth-v1',guestKey='copes-cart-v2';
  const qty=q=>Number.isSafeInteger(q)&&q>=1&&q<=100000;
  const sku=s=>typeof s==='string'&&s.length>0&&s.length<=160;
  let started;
  async function client(){
    if(!started)started=(async()=>{
      try{
        const r=await fetch(url+'/rest/v1/storefront_customer_account_gate?select=enabled&singleton=eq.true',{headers:{apikey:key},cache:'no-store'});
        if(!r.ok||(await r.json())?.[0]?.enabled!==true||!window.supabase?.createClient)return null;
        return window.supabase.createClient(url,key,{auth:{storageKey,flowType:'pkce',persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
      }catch{return null;}
    })();
    return started;
  }
  async function verify(db){
    if(!db)return null;
    const {data:{session}={},error:sessionError}=await db.auth.getSession();
    if(sessionError||!session)return null;
    const {data:{user}={},error}=await db.auth.getUser();
    if(error||!user||user.id!==session.user?.id||user.is_anonymous||!user.email_confirmed_at)return null;
    const access=await db.from('staging_customer_access').select('user_id').eq('user_id',user.id).maybeSingle();
    return !access.error&&access.data?.user_id===user.id?user:null;
  }
  async function open(){const db=await client();return {db,user:await verify(db)};}
  const requireUser=account=>{if(!account?.db||!account?.user?.id)throw Error('Sign in again.');return account.user.id;};
  async function rows(account,table,columns){const id=requireUser(account);const r=await account.db.from(table).select(columns).eq('user_id',id);if(r.error)throw Error('Unable to load saved information.');return r.data||[];}
  async function cart(account){return new Map((await rows(account,'customer_cart_items','sku,quantity')).filter(r=>sku(r.sku)&&qty(r.quantity)).map(r=>[r.sku,r.quantity]));}
  async function setCartLine(account,product,quantity){
    const id=requireUser(account);if(!sku(product)||quantity!==0&&!qty(quantity))throw Error('Invalid cart item.');
    const table=account.db.from('customer_cart_items');
    const r=quantity===0?await table.delete().eq('user_id',id).eq('sku',product).select('sku'):
      await table.upsert({user_id:id,sku:product,quantity},{onConflict:'user_id,sku'}).select('sku').single();
    if(r.error||quantity!==0&&r.data?.sku!==product)throw Error('Unable to save cart.');
  }
  function guestCart(){try{const rows=Object.entries(JSON.parse(localStorage.getItem(guestKey)||'{}'));return new Map(rows.filter(([s,q])=>sku(s)&&qty(q)));}catch{return new Map();}}
  function saveGuest(items){try{localStorage.setItem(guestKey,JSON.stringify(Object.fromEntries(items)));}catch{}}
  async function mergeGuest(account){
    const existing=await cart(account);let count=0;
    for(const [s,q] of guestCart()) if(q>(existing.get(s)||0)){await setCartLine(account,s,q);count++;}
    return count;
  }
  async function favorites(account){return new Set((await rows(account,'customer_favorites','sku')).map(r=>r.sku).filter(sku));}
  async function setFavorite(account,product,on){
    const id=requireUser(account);if(!sku(product))throw Error('Invalid product.');const t=account.db.from('customer_favorites');
    const r=on?await t.upsert({user_id:id,sku:product},{onConflict:'user_id,sku'}).select('sku').single():await t.delete().eq('user_id',id).eq('sku',product).select('sku');
    if(r.error||on&&r.data?.sku!==product)throw Error('Unable to save favorite.');
  }
  async function addresses(account){return rows(account,'customer_shipping_addresses','slot,name,line1,line2,city,state,postal_code,country');}
  async function saveAddress(account,address){
    const id=requireUser(account);const slot=Number(address.slot);if(!Number.isInteger(slot)||slot<1||slot>5)throw Error('Invalid address slot.');
    const r=await account.db.from('customer_shipping_addresses').upsert({user_id:id,slot,name:String(address.name||'').trim(),line1:String(address.line1||'').trim(),line2:String(address.line2||'').trim(),city:String(address.city||'').trim(),state:String(address.state||''),postal_code:String(address.postal_code||'').trim(),country:'US'},{onConflict:'user_id,slot'}).select('slot').single();
    if(r.error||r.data?.slot!==slot)throw Error('Unable to save address.');
  }
  async function removeAddress(account,slot){const r=await account.db.from('customer_shipping_addresses').delete().eq('user_id',requireUser(account)).eq('slot',slot).select('slot');if(r.error)throw Error('Unable to remove address.');}
  async function orders(account){const r=await account.db.from('customer_order_summaries').select('order_id,created_at,status,items,subtotal_cents,total_cents,shipping_cents,tax_cents,refunded_cents,paid_at,fulfillment_status,tracking_status,tracking_number,tracking_carrier').eq('user_id',requireUser(account)).order('created_at',{ascending:false}).limit(100);if(r.error)throw Error('Unable to load orders.');return r.data||[];}
  async function catalog(){const r=await fetch(url+'/rest/v1/products?active=eq.true&select=sku,name',{headers:{apikey:key},cache:'no-store'});if(!r.ok)return new Map();return new Map((await r.json()).map(p=>[p.sku,p.name]));}
  window.copeCustomer={client,verify,open,cart,setCartLine,guestCart,saveGuest,mergeGuest,favorites,setFavorite,addresses,saveAddress,removeAddress,orders,catalog,storageKey};
})();
