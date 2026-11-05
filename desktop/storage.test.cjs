const {createStore}=require('./storage.cjs');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'daftar-storage-'));
 try{
  const store=createStore(directory);assert.equal(await store.read(),null);
  const sample=n=>JSON.stringify({version:1,salt:Buffer.alloc(16).toString('base64'),iv:Buffer.alloc(12,n).toString('base64'),data:Buffer.alloc(30,n).toString('base64')});
  await store.write(sample(1));assert.equal(await createStore(directory).read(),sample(1));
  await Promise.all([store.write(sample(2)),store.write(sample(3))]);
  assert.equal(await store.read(),sample(3));assert.equal(await fs.readFile(path.join(directory,'vault.previous.json'),'utf8'),sample(2));
  assert.throws(()=>store.write('{"entries":[]}'));assert.equal(await store.read(),sample(3));
  await fs.writeFile(store.file,'broken');await assert.rejects(()=>store.read());
  console.log('PASS: disk persistence, serialized atomic replacement, previous-save recovery, invalid write rejection, corrupt file detection');
 }finally{if(path.dirname(directory)===os.tmpdir()&&path.basename(directory).startsWith('daftar-storage-'))await fs.rm(directory,{recursive:true,force:true})}
})().catch(e=>{console.error(e.message);process.exitCode=1});
