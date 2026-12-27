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
 if(new URL(req.url).pathname==='/cats'){
  if(req.method==='GET'){const r=await env.DB.prepare("SELECT v FROM meta WHERE k='cats'").first();return res(r?JSON.parse(r.v):null)}
  if(req.method==='PUT'){const a=await req.json().catch(()=>null);
   if(!Array.isArray(a)||a.length>30||!a.every(n=>typeof n==='string'&&n&&n.length<=12))return res({error:'cats'},400);
   await env.DB.prepare("INSERT OR REPLACE INTO meta(k,v) VALUES('cats',?)").bind(JSON.stringify(a)).run();return res({ok:true})}
 }
 const m=new URL(req.url).pathname.match(/^\/prompts(?:\/([\w-]{1,40})(\/image)?)?$/);
 if(!m)return res({error:'not found'},404);
 const id=m[1];
 if(m[2]){const r=req.method==='GET'&&await env.DB.prepare('SELECT data FROM images WHERE id=?').bind(id).first();return r?res(r):res({error:'not found'},404)}
 if(req.method==='GET'&&!id)return res((await env.DB.prepare('SELECT id,title,body,cat,at,img FROM prompts ORDER BY at DESC').all()).results);
 if(req.method==='DELETE'&&id){await env.DB.prepare('DELETE FROM prompts WHERE id=?').bind(id).run();return res({ok:true})}
 if(req.method==='PUT'&&id){const p=await req.json().catch(()=>null);
  if(!p||typeof p.body!=='string'||!p.body||p.body.length>8000)return res({error:'body'},400);
  let img=Number(p.img)||0;
  if(typeof p.image==='string'){if(!p.image.startsWith('data:image/jpeg;base64,')||p.image.length>900000)return res({error:'image'},400);
   // 削除したプロンプトの画像は、次に画像を保存する時に片づける（「元に戻す」のため）
   await env.DB.prepare('DELETE FROM images WHERE id NOT IN (SELECT id FROM prompts)').run();
   await env.DB.prepare('INSERT OR REPLACE INTO images(id,data) VALUES(?,?)').bind(id,p.image).run();img=Date.now()}
  else if(p.image===null){await env.DB.prepare('DELETE FROM images WHERE id=?').bind(id).run();img=0}
  await env.DB.prepare('INSERT OR REPLACE INTO prompts(id,title,body,cat,at,img) VALUES(?,?,?,?,?,?)').bind(id,String(p.title||'').slice(0,60),p.body,String(p.cat||'作る'),Number(p.at)||Date.now(),img).run();
  return res({ok:true})}
 return res({error:'method'},405);
}};
