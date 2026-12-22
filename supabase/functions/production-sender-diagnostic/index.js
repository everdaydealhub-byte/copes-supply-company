// One-time verification is complete. Deliberately no provider calls, credentials, or order operations.
Deno.serve(()=>new Response(JSON.stringify({error:"Production sender diagnostic closed after verified delivery."}),{status:410,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}}));
