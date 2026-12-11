/* 从用户提供的沐猫源 index.js 原样提取，未改写业务逻辑。
 * 这是沐猫源 Node 服务端插件片段，不是可直接导入 Yingxia 的 CatVod Spider。
 */
var jumiCrypto=require("node:crypto");
function jumiDr(){
const JUMI_BOOT={pgUrl:"http://43.248.117.4:1122",yryUrl:"http://43.248.117.45:6001",basePath:"localhost",client:"http://43.248.117.45:6001/Client",auth:"Basic Og==",pgKey:"520720ygq",yryKey:"GN8ZGa4DmaHQrHhSTyQ3FwnhCQt68EXQ",loginMode:4};
const JUMI_APP_ID="10000";
const JUMI_UA={"User-Agent":"Dalvik/2.1.0","Connection":"Keep-Alive"};
const G={pgUrl:"",yryUrl:"",basePath:"",client:"",auth:"",pgKey:"",yryKey:"",token:"",clientMode:1,maxClient:2,loginMode:4,booted:false,regged:false,user:"",pwd:"",markcode:""};
const JUMI_CK=new Map();
function jS(t){return t==null?"":String(t)}
function jInt(t,e){const r=Number.parseInt(t,10);return Number.isFinite(r)?r:e==null?0:e}
function jMd5(t){return jumiCrypto.createHash("md5").update(jS(t),"utf8").digest("hex")}
function jQuote(t){return encodeURIComponent(jS(t)).replace(/[!'()*]/g,c=>"%"+c.charCodeAt(0).toString(16).toUpperCase())}
function jRc4(t,e){
const k=Buffer.isBuffer(t)?t:Buffer.from(jS(t),"utf8"),d=Buffer.isBuffer(e)?e:Buffer.from(jS(e),"utf8");
const S=new Uint8Array(256);for(let i=0;i<256;i++)S[i]=i;
let j=0;for(let i=0;i<256;i++){j=(j+S[i]+k[i%k.length])&255;const x=S[i];S[i]=S[j];S[j]=x}
const o=Buffer.alloc(d.length);let i=0;j=0;
for(let x=0;x<d.length;x++){i=(i+1)&255;j=(j+S[i])&255;const y=S[i];S[i]=S[j];S[j]=y;o[x]=d[x]^S[(S[i]+S[j])&255]}
return o}
function jL(t,e){return jRc4(e,jS(t)).toString("hex")}
function jU(t,e){try{return jRc4(e||G.pgKey,Buffer.from(jS(t),"hex")).toString("utf8")}catch{return""}}
function jSig(){const tt=String(Math.floor(Date.now()/1e3));return "key="+jL(tt,tt)+"&tt="+tt}
function jCacheGet(t){const e=JUMI_CK.get(t);return e&&e.exp>Date.now()?e.val:(e&&JUMI_CK.delete(t),null)}
function jCacheSet(t,e,r){JUMI_CK.size>=64&&JUMI_CK.delete(JUMI_CK.keys().next().value);JUMI_CK.set(t,{exp:Date.now()+r,val:e})}
async function jHttp(t,e,r,n){const h=Object.assign({},JUMI_UA,r||{});G.auth&&(h["Authorization"]=G.auth);
let b=null;e!=null&&(b=new URLSearchParams(e).toString(),h["Content-Type"]="application/x-www-form-urlencoded");
const c=new AbortController(),tm=setTimeout(()=>c.abort(),(n||10)*1e3);
try{const s=await fetch(t,{method:b?"POST":"GET",headers:h,body:b,signal:c.signal});return await s.text()}finally{clearTimeout(tm)}}
function jW(t){try{return JSON.parse(jU(jS(t).trim()))}catch{}try{const e=JSON.parse(t);return e&&typeof e=="object"?e:{}}catch{return{}}}
function jWKey(t,e){try{return JSON.parse(jU(jS(t).trim(),e))}catch{}try{return JSON.parse(t)}catch{return{}}}
function jBoot(){if(G.booted)return!!G.pgUrl;
try{for(const k of Object.keys(JUMI_BOOT))G[k]=JUMI_BOOT[k];G.booted=true}catch{G.booted=false}
return G.booted}
function jRand(t){let c="";for(let i=0;i<t;i++)c+="0123456789abcdef"[Math.floor(Math.random()*16)];return c}
function jRandDigits(t){let c="";for(let i=0;i<t;i++)c+=String(Math.floor(Math.random()*10));return c}
function jRandHexByte(t){let c="";for(let i=0;i<t;i++)c+=Math.floor(Math.random()*256).toString(16).toUpperCase().padStart(2,"0");return c}
let jLoginJob=null;
function jRegLogin(){
if(G.regged)return Promise.resolve();
if(jLoginJob)return jLoginJob;
jLoginJob=(async()=>{
if(G.regged)return;
if(!(G.user&&G.pwd&&G.markcode)){
let c;G.loginMode===2?c=jRand(16):G.loginMode===3?c=jRandHexByte(6):c=jRandDigits(9);
G.user=G.pwd=G.markcode=c;
try{const ip=jS(await jHttp(G.yryUrl+"/ip.json")).trim(),tt=String(Math.floor(Date.now()/1e3));
const c2="user="+G.user+"&password="+G.pwd+"&markcode="+G.markcode+"&t="+tt+"&name=xiaomi&phone=xiaomi";
await jHttp("http://"+ip+"/api.php?app="+JUMI_APP_ID+"&act=user_reg",{data:jL(c2,G.pgKey),sign:jMd5(c2+"&"+G.pgKey)})}catch{}}
try{const tt=String(Math.floor(Date.now()/1e3));
const a="account="+G.user+"&password="+G.pwd+"&markcode="+G.markcode+"&t="+tt;
const r=JSON.parse(await jHttp(G.yryUrl+"/api.php?app="+JUMI_APP_ID+"&act=user_logon",{data:jL(a,G.pgKey),sign:jMd5(a+"&"+G.pgKey)}));
const msg=r.msg;
let tk="";try{tk=jS(JSON.parse(jU(jS(msg).trim(),G.yryKey)).token)}catch{try{tk=jS(JSON.parse(msg).token)}catch{}}
G.token=tk;G.regged=!!G.token}catch{G.regged=false}})().finally(()=>{jLoginJob=null});
return jLoginJob}
async function jUrlOk(u){try{
const c=new AbortController(),tm=setTimeout(()=>c.abort(),6e3);
try{const r=await fetch(u,{headers:{"User-Agent":"Windows","Range":"bytes=0-63"},signal:c.signal});
const b=Buffer.from(await r.arrayBuffer()).subarray(0,64);
return !(b.subarray(0,1).toString()==="{"&&b.subarray(0,40).includes('"code"'))}finally{clearTimeout(tm)}
}catch{return true}}
function jNorm(t){return jS(t).toLowerCase().replace(/[\s\-_.·:：,，.。!！?？()'"“”‘’（）\[\]【】《》<>]+/g,"")}
function jSeasonKey(t){let n=jNorm(t);n=n.replace(/4k$/,"");
let m=n.match(/第(\d{1,2})[季部]/);if(m)return[n.slice(0,m.index),m[1]];
m=n.match(/^(.*?)(\d{1,2})$/);if(m&&["2","3","4","5","6"].includes(m[2]))return[m[1],m[2]];
return[n,""]}
function jGroupMerge(t){
const groups=[];
for(const v of (t||[])){const k=jSeasonKey(v&&v.vod_name),hit=groups.find(g=>g.k[0]===k[0]&&g.k[1]===k[1]);
hit?hit.arr.push(v):groups.push({k,arr:[v]})}
const out=[];
for(const g of groups){
if(g.arr.length===1){out.push(g.arr[0]);continue}
let best=g.arr[0];
for(const v of g.arr)if(/第\s*\d{1,2}\s*[季部]/.test(jS(v.vod_name))){best=v;break}
const merged=Object.assign({},best);
merged.vod_id=g.arr.map(x=>jS(x.vod_id)).join("|");
merged.vod_remarks=(jS(best.vod_remarks)||"")+" ·多源合并";
out.push(merged)}
return out}
function jX(data){const out=[];
for(const a of (Array.isArray(data)?data:[])){if(!a||typeof a!="object")continue;
out.push({vod_id:jS(a.tjurl||a.nextlink||""),vod_name:jS(a.tjinfo||a.title||""),vod_pic:jS(a.tjpicurl||a.pic||""),vod_remarks:jS(a.state||""),vod_year:jS(a.pubtime||"").slice(0,4)})}
return out}
async function jPool4K(){
const now=Date.now(),hit=jCacheGet("4k_pool");
if(hit)return hit;
let pool=[];
try{
const cats=jW(await jHttp(G.pgUrl+"/api.php/"+G.basePath+"/Category?"+jSig()));
const c4=(Array.isArray(cats)?cats:[]).find(c=>jS(c&&c.type_name).toLowerCase().includes("4k"));
const k4=c4?jS(c4.type_en):"";
if(k4)for(const pg of [1,2]){try{
const d=jW(await jHttp(G.pgUrl+"/api.php/"+G.basePath+"/vod/?ac=list&class="+jQuote(k4)+"&page="+pg+"&"+jSig()));
const items=Array.isArray(d&&d.data)?d.data:[];
if(!items.length)break;
for(const a of items)pool.push({vod_id:jS(a.tjurl||a.nextlink||""),vod_name:jS(a.tjinfo||a.title||""),vod_pic:jS(a.tjpicurl||a.pic||""),vod_remarks:jS(a.state||""),vod_year:jS(a.pubtime||"").slice(0,4)})}catch{break}}
}catch{}
jCacheSet("4k_pool",pool,6e5);
return pool}
async function home(){
const classes=[{type_id:"home",type_name:"首页"}];
if(jBoot()){try{
const cats=jW(await jHttp(G.pgUrl+"/api.php/"+G.basePath+"/Category?"+jSig()));
for(const c of (Array.isArray(cats)?cats:[]))if(jS(c&&c.type_status)==="1"&&!jS(c&&c.type_name).toLowerCase().includes("4k"))classes.push({type_id:jS(c.type_en),type_name:jS(c.type_name)})}catch{}}
const filters={};
const vals=names=>[{n:"全部",v:""}].concat(names.map(n=>({n,v:n})));
const rows=[{key:"by",name:"排序",value:vals(["time","hits","score"])},
{key:"class",name:"题材",value:vals(["武侠","仙侠","玄幻","古装","宫廷","都市","悬疑","推理","喜剧","爱情","科幻","奇幻","动画","冒险","战争","历史","犯罪","剧情","家庭","青春","恐怖","惊悚","真人秀","歌舞"])},
{key:"area",name:"地区",value:vals(["大陆","香港","台湾","美国","韩国","日本","泰国","英国","法国","印度","新加坡","其他"])},
{key:"year",name:"年份",value:vals((()=>{const a=[];for(let y=2026;y>=2010;y--)a.push(String(y));return a})())},
{key:"lang",name:"语言",value:vals(["国语","粤语","英语","韩语","日语","泰语","法语","其他"])}];
for(const c of classes)if(c.type_id!=="home")filters[c.type_id]=rows.map(r=>Object.assign({},r,{init:""}));
return{class:classes,filters}}
async function homeVod(){
if(!jBoot())return{list:[]};
const now=Date.now(),hit=jCacheGet("k");
if(hit)return{list:hit};
let merged=[];
try{merged=jX(jW(await jHttp(G.pgUrl+"/api.php/"+G.basePath+"/top?"+jSig())).data)}catch{merged=[]}
try{
const catRaw=jW(await jHttp(G.pgUrl+"/api.php/"+G.basePath+"/Category?"+jSig()));
const cats=(Array.isArray(catRaw)?catRaw:[]).filter(c=>jS(c&&c.type_status)==="1");
const parts=await Promise.all(cats.map(async c=>{try{
const d=jW(await jHttp(G.pgUrl+"/api.php/"+G.basePath+"/vod/?ac=list&class="+jQuote(c.type_en)+"&page=1&"+jSig()));
return jX(d&&d.data).slice(0,6)}catch{return[]}}));
for(const p of parts)merged=merged.concat(p)}catch{}
const mine=new Set(merged.map(v=>jS(v.vod_id)));
const pool=jGroupMerge(merged.concat(await jPool4K()));
const out=pool.filter(v=>jS(v.vod_id).split("|").some(x=>mine.has(x))).slice(0,30);
jCacheSet("k",out,6e5);
return{list:out}}
async function category(t){
const tid=jS(t&&t.body&&t.body.id);
if(!jBoot())return{list:[],page:1,pagecount:1};
if(tid==="home")return{list:(await homeVod()).list,page:1,pagecount:1};
let page=1;try{page=jInt(t&&t.body&&t.body.page,1)||1}catch{page=1}
let pc=page;
try{
const ext=t&&t.body&&t.body.filters&&typeof t.body.filters=="object"?t.body.filters:{};
let extra="";
for(const k of ["by","class","area","year","lang"]){const v=ext[k];v&&(extra+=k+"="+jQuote(v)+"&")}
const u=G.pgUrl+"/api.php/"+G.basePath+"/vod/?ac=list&class="+jQuote(tid)+"&page="+page+"&"+extra+jSig();
const d=jW(await jHttp(u));
let lst=jX(d&&d.data);
try{
const mine=new Set(lst.map(v=>jS(v.vod_id)));
const pool=jGroupMerge(lst.concat(await jPool4K()));
lst=pool.filter(v=>jS(v.vod_id).split("|").some(x=>mine.has(x)))}catch{}
pc=jInt(d&&d.totalpage,page)||page;
if(!lst.length)pc=page;
return{list:lst,page,pagecount:pc}}catch{return{list:[],page,pagecount:pc}}}
async function search(t){
if(!jBoot())return{list:[]};
const page=jInt(t&&t.body&&t.body.page,1)||1;
const key=t&&t.body?((t.body.wd!=null?t.body.wd:t.body.key)):"";
try{
const u=G.pgUrl+"/api.php/"+G.basePath+"/So/?ac=list&zm="+jQuote(key)+"&page="+page+"&"+jSig();
const d=jW(await jHttp(u));
const lst=jX(d&&d.data);
const dedup=jGroupMerge(lst);
const pc=jInt(d&&d.totalpage,0)||(dedup.length>=10?page+1:page);
return{list:dedup,page,pagecount:pc}}catch{return{list:[]}}}
async function detailRaw(vid){
if(!jBoot())return{list:[]};
vid=jS(vid);
if(vid.includes("|")){
const rows=new Map();let base=null;
for(const one of vid.split("|")){
const rd=await detail({body:{id:one}});
if(!rd.list||!rd.list.length)continue;
const d=rd.list[0];base=d;
const f=jS(d.vod_play_from).split("$$$"),u2=jS(d.vod_play_url).split("$$$");
for(let i=0;i<f.length;i++){const ln=f[i],u=u2[i]==null?"":u2[i];if(!ln)continue;
const is4k=ln.toLowerCase().includes("4k");
if(rows.has(ln)){const[o4k,ou]=rows.get(ln);
if(u.split("#").length>jS(ou).split("#").length)rows.set(ln,[o4k||is4k,u])}
else rows.set(ln,[is4k,u])}}
if(!rows.size||base===null)return{list:[]};
const ordered=Array.from(rows.entries()).sort((a,b)=>(a[1][0]?0:1)-(b[1][0]?0:1));
const out=Object.assign({},base);
out.vod_play_from=ordered.map(x=>x[0]).join("$$$");
out.vod_play_url=ordered.map(x=>x[1][1]).join("$$$");
return{list:[out]}}
try{
await jRegLogin();
const n="token="+G.token+"&t="+String(Math.floor(Date.now()/1e3));
const r=JSON.parse(await jHttp(G.yryUrl+"/api.php?app="+JUMI_APP_ID+"&act=motion",{data:jL(n,G.pgKey),sign:jMd5(n+"&"+G.pgKey)}));
const msg=(r&&r.msg)||{};
G.clientMode=jInt(msg.Clientmode,0);
if(G.clientMode===0&&jS(msg.Try)!=="1")return{list:[]};
const i=jW(await jHttp(G.pgUrl+"/api.php/"+G.basePath+"/vod/"+vid+"&"+jSig()));
const show={};
let plist=[];try{plist=JSON.parse(jU(i.player))}catch{try{plist=JSON.parse(i.player)}catch{plist=[]}}
for(const p of (Array.isArray(plist)?plist:[]))if(p&&p.from&&p.from!==p.show)show[p.from]=p.show;
const vlist=(i&&i.videolist)||{};
const srcRows=[];
for(const name of Object.keys(vlist)){
const disp=show[name]||name,is4k=(jS(name)+jS(disp)).toLowerCase().includes("4k");
const eps=[];
for(const ep of (vlist[name]||[])){const tt=jS(ep&&ep.title).replace(/[$#]/g,"");
const oid=jQuote(jS(i&&i.title)+"-"+tt).replace(/%20/g,"+")+"@"+jS(ep&&ep.url);
eps.push(tt+"$"+oid)}
if(eps.length)srcRows.push([is4k,disp,eps.join("#")])}
srcRows.sort((a,b)=>(a[0]?0:1)-(b[0]?0:1));
const froms=srcRows.map(x=>x[1]),urls=srcRows.map(x=>x[2]);
const U_=v=>Array.isArray(v)?v.join(","):jS(v||"");
return{list:[{vod_id:vid,vod_name:jS(i&&i.title),vod_pic:jS(i&&i.img_url),vod_remarks:jS(i&&i.trunk),vod_year:jS(i&&i.pubtime).slice(0,4),vod_area:U_(i&&i.area),vod_actor:U_(i&&i.actor),vod_director:U_(i&&i.director),vod_content:jS(i&&i.intro),vod_play_from:froms.join("$$$"),vod_play_url:urls.join("$$$")}]}
}catch{return{list:[]}}}
async function detail(t){
const ids=t&&t.body?(Array.isArray(t.body.id)?t.body.id:[t.body.id]):[];
if(!ids.length||ids[0]==null)return{list:[]};
const vid=jS(ids[0]);
const d0=await detailRaw(vid);
if(!d0.list||!d0.list.length)return d0;
let d=d0.list[0];
try{
const ck="exp:"+vid,hit=jCacheGet(ck);
if(hit)return{list:[hit]};
const title=jS(d.vod_name).trim();
if(title&&!title.startsWith("http")){
const s=await search({body:{wd:title,page:1}});
const mine=new Set(vid.split("|"));
let sibs=null;
for(const v of jGroupMerge(s.list||[])){const ids2=new Set(jS(v.vod_id).split("|"));
if(Array.from(ids2).some(x=>mine.has(x))){sibs=Array.from(ids2).filter(x=>!mine.has(x));break}}
if(sibs&&sibs.length){
const rows=new Map();
const f0=jS(d.vod_play_from).split("$$$"),u0=jS(d.vod_play_url).split("$$$");
for(let i=0;i<f0.length;i++)if(f0[i])rows.set(f0[i],[f0[i].toLowerCase().includes("4k"),u0[i]==null?"":u0[i]]);
const _dds=await Promise.all(sibs.map(oid=>detailRaw(oid).catch(()=>null)));
for(const dd of _dds){
if(!dd||!dd.list||!dd.list.length)continue;
const d2=dd.list[0];
const f=jS(d2.vod_play_from).split("$$$"),u2=jS(d2.vod_play_url).split("$$$");
for(let i=0;i<f.length;i++){const ln=f[i],u=u2[i]==null?"":u2[i];if(!ln)continue;
const is4k=ln.toLowerCase().includes("4k");
if(rows.has(ln)){const[o4k,ou]=rows.get(ln);
if(u.split("#").length>jS(ou).split("#").length)rows.set(ln,[o4k||is4k,u])}
else rows.set(ln,[is4k,u])}}
const ordered=Array.from(rows.entries()).sort((a,b)=>(a[1][0]?0:1)-(b[1][0]?0:1));
d=Object.assign({},d);
d.vod_play_from=ordered.map(x=>x[0]).join("$$$");
d.vod_play_url=ordered.map(x=>x[1][1]).join("$$$")}}
jCacheSet(ck,d,6e5)
}catch{}
return{list:[d]}}
async function play(t){
if(!jBoot())return{parse:0,url:""};
const c=jS(t&&t.body&&t.body.id);
const s=c.indexOf("@");
const series=s>-1?c.slice(0,s):"",url=s>-1?c.slice(s+1):c;
await jRegLogin();
const f="&account="+G.user+"&password="+G.pwd+"&series="+series+"&edition=1.0";
let out="",jx=0,tried=0;
for(let k=1;k<=3;k++){
if(tried>G.maxClient)break;
try{
if(jS(G.client).startsWith("http")){
const e=k===1?G.client+"/?url="+url:G.client+k+"/?url="+url;
const body=G.clientMode===1?await jHttp(e,{app:JUMI_APP_ID,key:jL(f,G.pgKey)}):await jHttp(e+"&app="+JUMI_APP_ID+f);
let a=null;try{a=JSON.parse(jU(jS(body).trim()))}catch{a=null}
if(!a||typeof a!="object"){try{a=JSON.parse(jRc4(G.pgKey,Buffer.from(jS(body).trim(),"hex")).toString("utf8"))}catch{a=null}}
if(!a||typeof a!="object")out="";
else{G.maxClient=jInt(a.maxClient,G.maxClient)||G.maxClient;
const r=jS(a.url||"");
if(r.startsWith("http")){if(await jUrlOk(r)){out=r;break}out=""}}}
}catch{out=""}
tried++}
if(!out){try{const dec=jU(url);
if(/(?:www\.iqiyi|v\.qq|v\.youku|www\.mgtv|www\.bilibili)\.com/.test(dec)){jx=1;out=dec}}catch{}}
return{jx,parse:0,url:out,header:{"User-Agent":"Windows"}}}
async function init(t){G.booted=false;jBoot();return{}}
return{init,home,homeVod,category,detail,search,play}}
var JumiSite={meta:{key:"jumi",name:"☀剧迷|4K☀",type:3,searchable:1,quickSearch:1},api:async t=>{let e=jumiDr();t.post("/init",e.init),t.post("/home",e.home),t.post("/homeVod",e.homeVod),t.post("/category",e.category),t.post("/detail",e.detail),t.post("/play",e.play),t.post("/search",e.search)}};
