'use strict';
const crypto=require('node:crypto'),{promisify}=require('node:util');
const pbkdf2=promisify(crypto.pbkdf2),{createStore}=require('./storage.cjs'),model=require('../features-model.js');
const random=n=>crypto.randomBytes(n).toString('base64');
async function derive(password,salt){return pbkdf2(password,Buffer.from(salt,'base64'),310000,32,'sha256')}
function encrypt(data,key,salt){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);return {version:1,salt,iv:iv.toString('base64'),data:Buffer.concat([c.update(JSON.stringify(data)),c.final(),c.getAuthTag()]).toString('base64')}}
function decrypt(e,key){const bytes=Buffer.from(e.data,'base64'),c=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(e.iv,'base64'));c.setAuthTag(bytes.subarray(-16));return JSON.parse(Buffer.concat([c.update(bytes.subarray(0,-16)),c.final()]).toString())}
function createSecurity(directory){
 const store=createStore(directory),fake=createStore(require('node:path').join(directory,'workspace'));
 let session=null,failures=0,nextAttempt=0,pending=null,queue=Promise.resolve(),revision=0;
 const snapshots=new Map(),grants=new Map();
 const production=e=>['credential','social'].includes(e?.kind)&&['prod','production'].includes(String(e.environment).toLowerCase());
 const copy=x=>JSON.parse(JSON.stringify(x));
 function publicData(){const d=copy(session.data);d._revision=revision;
  const protectedIds=new Set(d.entries.filter(production).map(e=>e.id));
  d.entries=d.entries.map(e=>production(e)?{id:e.id,kind:e.kind,title:e.title,environment:e.environment,updated:e.updated||'',createdAt:e.createdAt||'',favorite:!!e.favorite,body:'',secret:'',username:'',url:'',lockedProduction:true}:e);
  d.queryVersions=d.queryVersions.filter(v=>!protectedIds.has(v.entityId));return d;
 }
 function remember(){snapshots.set(revision,copy(session.data));while(snapshots.size>40)snapshots.delete(snapshots.keys().next().value)}
 function response(){remember();return JSON.stringify(encrypt(publicData(),session.key,session.salt))}
 async function persist(data){model.validate(data);const out=encrypt(data,session.key,session.salt);if(session.mode==='real'){const current=await envelope();if(current?.security)out.security=current.security;await store.write(JSON.stringify(out))}else await fake.write(JSON.stringify(out));session.data=data;session.envelope=out;revision++;remember()}
 function grantValid(id,token){const g=grants.get(id);return g&&g.expires>Date.now()&&typeof token==='string'&&g.token===token}
 async function verifyActive(password){rate();locked();if(typeof password!=='string'||password.length>1024)return failed();const candidate=await derive(password,session.salt);if(!crypto.timingSafeEqual(candidate,session.key))return failed();failures=0;nextAttempt=0}
 const serial=fn=>{const task=queue.then(fn);queue=task.catch(()=>{});return task};
 function locked(){if(!session)throw Error('Unlock your notebook first')}
 async function envelope(){const text=await store.read();return text?JSON.parse(text):null}
 function rate(){if(Date.now()<nextAttempt)throw Error('Unable to unlock. Try again shortly.')}
 function failed(){failures++;nextAttempt=Date.now()+Math.min(30000,250*2**Math.min(failures,7));throw Error('Unable to verify credentials')}
 function clear(){session=null;pending=null;snapshots.clear();grants.clear();revision=0}
 async function verify(password){locked();if(session.mode!=='real')throw Error('Unable to verify credentials');const e=await envelope();try{const k=await derive(password,e.salt);decrypt(e,k);return e}catch{return failed()}}
 return {
  store,flush:()=>queue.then(()=>Promise.all([store.flush(),fake.flush()])),lock:clear,
  isReal:()=>session?.mode==='real',
  read:async()=>session?response():(await store.read())?'locked':null,
  unlock:password=>serial(async()=>{rate();clear();if(typeof password!=='string'||password.length<8||password.length>1024)return failed();const e=await envelope();
   if(!e){const salt=random(16),key=await derive(password,salt);const data=model.migrate({entries:[],expenses:[]}),created=encrypt(data,key,salt);await store.write(JSON.stringify(created));session={mode:'real',key,salt,envelope:created,data};return response()}
   // Derive both candidates before deciding. No vault mode is returned to the renderer.
   const [key,duressKey]=await Promise.all([derive(password,e.salt),derive(password,e.security?.duress?.salt||e.salt)]);
   try{const data=decrypt(e,key);model.validate(data);session={mode:'real',key,salt:e.salt,envelope:e,data};failures=0;nextAttempt=0;return response()}catch{}
   try{if(!e.security?.duress)throw Error();const marker=decrypt(e.security.duress,duressKey);if(marker.marker!=='workspace')throw Error();let f=await fake.read();f=f?JSON.parse(f):encrypt(model.migrate({entries:[],expenses:[]}),duressKey,e.security.duress.salt);const data=decrypt(f,duressKey);session={mode:'fake',key:duressKey,salt:f.salt,envelope:f,data};failures=0;nextAttempt=0;return response()}catch{return failed()}
  }),
  write:(text,tokens={})=>serial(async()=>{locked();const incoming=JSON.parse(text);if(incoming.salt!==session.salt)throw Error('Use verified restore to replace the vault');let data=decrypt(incoming,session.key);model.validate(data);const base=snapshots.get(data._revision??revision);if(!base)throw Error('Reload the notebook before saving');
   for(const old of base.entries.filter(production)){const next=data.entries.find(e=>e.id===old.id);if(next){
    if(next.lockedProduction){if(next.kind!==old.kind||next.environment!==old.environment)throw Error('Re-authenticate before editing Production credentials');const favorite=next.favorite;Object.keys(next).forEach(k=>delete next[k]);Object.assign(next,copy(old),{favorite})}
    else if(!grantValid(old.id,tokens[old.id]))throw Error('Re-authenticate before editing Production credentials');
   }}
   data.entries.forEach(e=>delete e.lockedProduction);data=model.merge(base,data,session.data);delete data._revision;
   model.track(session.data,data,crypto.randomUUID,new Date().toISOString());await persist(data);return {data:publicData(),audit:publicData().audit,queryVersions:publicData().queryVersions};
  }),
  reauthenticate:options=>serial(async()=>{await verifyActive(options.password);const e=session.data.entries.find(e=>e.id===options.id);if(!production(e))throw Error('Credential not available');const token=random(32),expires=Date.now()+60000;grants.set(e.id,{token,expires});return {token,expiresAt:expires}}),
  reveal:options=>serial(async()=>{locked();if(!grantValid(options.id,options.token))throw Error('Re-authentication required');const entry=session.data.entries.find(e=>e.id===options.id);if(!production(entry))throw Error('Credential not available');return {entry:copy(entry),expiresAt:grants.get(entry.id).expires}}),
  export:password=>serial(async()=>{await verifyActive(password);return JSON.stringify(encrypt(session.data,session.key,session.salt))}),
  scratchRead:()=>{locked();return model.scratchState(session.data)},
  scratchChange:request=>serial(async()=>{locked();const data=copy(session.data);model.scratchChange(data,request,crypto.randomUUID,new Date().toISOString());model.track(session.data,data,crypto.randomUUID,new Date().toISOString());await persist(data);return model.scratchState(data)}),
  configure:options=>serial(async()=>{rate();const e=await verify(options.currentPassword);e.security||={};let recoveryCode=null;
   if(options.duressPassword){if(options.duressPassword.length<8||options.duressPassword.length>1024||options.duressPassword===options.currentPassword)throw Error('Use a different password of at least 8 characters');const salt=random(16),key=await derive(options.duressPassword,salt);e.security.duress=encrypt({marker:'workspace'},key,salt);await fake.write(JSON.stringify(encrypt(model.migrate({entries:[],expenses:[]}),key,salt)))}
   if(options.disableDuress)delete e.security.duress;
   if(options.recovery){recoveryCode=crypto.randomBytes(32).toString('hex');const salt=random(16),key=await derive(recoveryCode,salt);e.security.recovery=encrypt({key:session.key.toString('base64')},key,salt)}
   const data=decrypt(e,session.key);model.migrate(data);data.audit.push({id:crypto.randomUUID(),entityType:'security',entityId:'local',action:'UPDATE',timestamp:new Date().toISOString(),userId:'local',metadata:{securitySettingsChanged:true}});
   const out=encrypt(data,session.key,e.salt);out.security=e.security;await store.write(JSON.stringify(out));session.envelope=out;session.data=data;return {recoveryCode};
  }),
  requestReset:code=>serial(async()=>{rate();pending=null;const e=await envelope();try{if(typeof code!=='string'||code.length>1024||!e?.security?.recovery)throw Error();const key=await derive(code,e.security.recovery.salt),recovered=decrypt(e.security.recovery,key),data=decrypt(e,Buffer.from(recovered.key,'base64'));const token=random(32);pending={hash:crypto.createHash('sha256').update(token).digest('hex'),expires:Date.now()+15*60000,key:Buffer.from(recovered.key,'base64'),fingerprint:JSON.stringify(e.security.recovery)};return {token,expiresIn:900}}catch{return failed()}}),
  reset:options=>serial(async()=>{rate();if(!pending||pending.expires<Date.now()||typeof options.token!=='string'||crypto.createHash('sha256').update(options.token).digest('hex')!==pending.hash)throw Error('Invalid or expired reset request');if(typeof options.password!=='string'||options.password.length<8||options.password.length>1024)throw Error('Use at least 8 characters');const e=await envelope();if(JSON.stringify(e.security?.recovery)!==pending.fingerprint)throw Error('Invalid reset request');const data=decrypt(e,pending.key);model.migrate(data);data.audit.push({id:crypto.randomUUID(),entityType:'security',entityId:'local',action:'PASSWORD_RESET',timestamp:new Date().toISOString(),userId:'local'});const salt=random(16),key=await derive(options.password,salt);await store.write(JSON.stringify(encrypt(data,key,salt)));clear();return true}),
  restore:(text,password)=>serial(async()=>{if(session?.mode==='fake')throw Error('Unable to restore');const e=JSON.parse(text),key=await derive(password,e.salt),data=decrypt(e,key);model.validate(data);const out=encrypt(data,key,e.salt);await store.write(JSON.stringify(out));clear();return true})
 };
}
module.exports={createSecurity,derive,encrypt,decrypt};
