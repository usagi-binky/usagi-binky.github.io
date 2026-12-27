// じぶん用 Prompt Box の保存先（Cloudflare Workers + D1）
// 最初に送られた合言葉を登録し、それ以降は同じ合言葉だけ通す。保存するのはハッシュだけ。
const ORIGIN='https://usagi-binky.github.io';
const H={'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Headers':'Authorization,Content-Type','Access-Control-Allow-Methods':'GET,PUT,DELETE,OPTIONS','Cache-Control':'no-store'};
const res=(o,s=200)=>Response.json(o,{status:s,headers:H});
export default{async fetch(req,env){
 if(req.method==='OPTIONS')return new Response(null,{headers:H});
 let key='';try{key=decodeURIComponent((req.headers.get('Authorization')||'').replace(/^Bearer /,''))}catch{}
 if(key.length<8||key.length>200)return res({error:'key'},401);
 const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('mybox:'+key)))].map(b=>b.toString(16).padStart(2,'0')).join('');
 await env.DB.prepare("INSERT OR IGNORE INTO meta(k,v) VALUES('key',?)").bind(hash).run();
 if((await env.DB.prepare("SELECT v FROM meta WHERE k='key'").first()).v!==hash)return res({error:'key'},401);
 const m=new URL(req.url).pathname.match(/^\/prompts(?:\/([\w-]{1,40}))?$/);
 if(!m)return res({error:'not found'},404);
 const id=m[1];
 if(req.method==='GET'&&!id)return res((await env.DB.prepare('SELECT id,title,body,cat,at FROM prompts ORDER BY at DESC').all()).results);
 if(req.method==='DELETE'&&id){await env.DB.prepare('DELETE FROM prompts WHERE id=?').bind(id).run();return res({ok:true})}
 if(req.method==='PUT'&&id){const p=await req.json().catch(()=>null);
  if(!p||typeof p.body!=='string'||!p.body||p.body.length>8000)return res({error:'body'},400);
  await env.DB.prepare('INSERT OR REPLACE INTO prompts(id,title,body,cat,at) VALUES(?,?,?,?,?)').bind(id,String(p.title||'').slice(0,60),p.body,String(p.cat||'作る'),Number(p.at)||Date.now()).run();
  return res({ok:true})}
 return res({error:'method'},405);
}};
