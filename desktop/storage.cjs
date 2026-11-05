const fs=require('node:fs/promises');
const path=require('node:path');
function validate(text){
 if(typeof text!=='string'||Buffer.byteLength(text)>50*1024*1024)throw Error('Invalid vault size');
 const e=JSON.parse(text);
 if(e.version!==1||typeof e.salt!=='string'||typeof e.iv!=='string'||typeof e.data!=='string'||Buffer.from(e.salt,'base64').length!==16||Buffer.from(e.iv,'base64').length!==12||Buffer.from(e.data,'base64').length<16)throw Error('Invalid encrypted vault');
}
function createStore(directory){
 const file=path.join(directory,'vault.json'),backup=path.join(directory,'vault.previous.json');let queue=Promise.resolve();
 async function read(){try{const text=await fs.readFile(file,'utf8');validate(text);return text}catch(e){if(e.code==='ENOENT')return null;throw e}}
 function write(text){
  validate(text);
  const task=queue.then(async()=>{
   await fs.mkdir(directory,{recursive:true});
   const temporary=path.join(directory,'vault.pending.json');
   const handle=await fs.open(temporary,'w',0o600);
   try{await handle.writeFile(text,'utf8');await handle.sync()}finally{await handle.close()}
   try{await fs.copyFile(file,backup)}catch(e){if(e.code!=='ENOENT')throw e}
   await fs.rename(temporary,file);
  });queue=task.catch(()=>{});return task;
 }
 return {read,write,directory,file,flush:()=>queue};
}
module.exports={createStore,validate};
