const {app,BrowserWindow,ipcMain,shell,dialog}=require('electron');
const path=require('node:path'),fs=require('node:fs/promises'),crypto=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {createSecurity}=require('./security.cjs');
const root=path.resolve(__dirname,'..'),page=pathToFileURL(path.join(root,'index.html')).href;
let window,store,security,quitting=false;
const scratchWindows=new Set();
const scratchPage=pathToFileURL(path.join(root,'scratchpad.html')).href;
function isScratchPage(url){try{const u=new URL(url);u.hash='';return u.href===scratchPage}catch{return false}}
function isAppPage(url){try{const parsed=new URL(url);parsed.hash='';return parsed.href===page}catch{return false}}
if(!app.requestSingleInstanceLock()){app.quit()}else{
 app.on('second-instance',()=>{if(window){if(window.isMinimized())window.restore();window.focus()}});
 app.whenReady().then(async()=>{
  security=createSecurity(path.join(app.getPath('home'),'DaftarData'));store=security.store;
  await fs.mkdir(store.directory,{recursive:true});
  function handle(channel,fn,allowScratch=false){ipcMain.handle(channel,async(event,...args)=>{const main=event.sender===window.webContents&&isAppPage(event.senderFrame.url),scratch=allowScratch&&[...scratchWindows].some(w=>w.webContents===event.sender)&&isScratchPage(event.senderFrame.url);if((!main&&!scratch)||event.senderFrame!==event.sender.mainFrame)throw Error('Invalid sender');try{return await fn(...args)}catch(error){const allowed=['This scratchpad','This record changed','Enter a folder','Destination folder','Re-authenticat','Reload the notebook'];throw Error(allowed.some(prefix=>error.message.startsWith(prefix))?error.message:'Unable to complete request. Check your inputs and try again.')}})}
  const notify=()=>{for(const w of [window,...scratchWindows])if(!w.isDestroyed())w.webContents.send('vault:changed')};
  handle('vault:read',()=>security.read());handle('vault:write',async(text,tokens)=>{const result=await security.write(text,tokens);notify();return result});
  handle('vault:reauthenticate',options=>security.reauthenticate(options));handle('vault:reveal',options=>security.reveal(options));handle('vault:export',password=>security.export(password));
  handle('scratch:read',()=>security.scratchRead(),true);handle('scratch:change',async request=>{const result=await security.scratchChange(request);notify();return result},true);
  handle('scratch:open',async id=>{
   security.scratchRead();
   const existing=[...scratchWindows].find(w=>!w.isDestroyed());if(existing){existing.webContents.send('scratch:select',id||'');existing.focus();return true}
   const child=new BrowserWindow({width:1120,height:850,minWidth:320,minHeight:320,title:'Daftar Scratchpad',autoHideMenuBar:true,show:process.env.DAFTAR_TEST_MODE!=='1',webPreferences:{preload:path.join(__dirname,'scratch-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});scratchWindows.add(child);child.on('closed',()=>scratchWindows.delete(child));
   child.webContents.setWindowOpenHandler(()=>({action:'deny'}));child.webContents.on('will-navigate',(event,url)=>{if(!isScratchPage(url))event.preventDefault()});child.webContents.on('will-attach-webview',event=>event.preventDefault());
   await child.loadFile(path.join(root,'scratchpad.html'),{hash:id||''});return true;
  });
  handle('vault:unlock',password=>security.unlock(password));handle('vault:lock',()=>security.lock());
  handle('vault:configure',options=>security.configure(options));handle('vault:request-reset',code=>security.requestReset(code));handle('vault:reset',options=>security.reset(options));handle('vault:restore',(text,password)=>security.restore(text,password));
  handle('vault:info',()=>({directory:store.directory,file:store.file}));
  handle('vault:open-folder',()=>{if(!security.isReal())throw Error('Unlock required');return shell.openPath(store.directory)});
  handle('vault:workspace-files',async()=>{
   if(app.isPackaged||!security.isReal())return [];
   const files={'accounts.txt':'credential','credentials.txt':'credential','keys.txt':'credential','query.txt':'query','orders.txt':'note','notes.txt':'note','meetings.txt':'meeting'},entries=[];
   for(const [title,kind] of Object.entries(files)){
    const workspace=process.env.DAFTAR_TEST_MODE==='1'&&process.env.DAFTAR_TEST_WORKSPACE?process.env.DAFTAR_TEST_WORKSPACE:path.join(root,'..');
    const file=path.join(workspace,title);let bytes;
    try{const stat=await fs.lstat(file);if(!stat.isFile()||stat.isSymbolicLink())continue;bytes=await fs.readFile(file)}catch(e){if(e.code==='ENOENT')continue;throw e}
    let body;try{body=new TextDecoder(bytes[0]===255&&bytes[1]===254?'utf-16le':bytes[0]===254&&bytes[1]===255?'utf-16be':'utf-8',{fatal:true}).decode(bytes)}catch{body=new TextDecoder('windows-1256').decode(bytes)}
    entries.push({title,kind,body,sourceId:crypto.createHash('sha256').update(title).digest('hex')});
   }return entries;
  });
  window=new BrowserWindow({width:1320,height:900,minWidth:480,minHeight:650,title:'Daftar',autoHideMenuBar:true,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  window.webContents.on('did-start-loading',()=>{for(const child of scratchWindows)child.destroy();security.lock()});
  window.webContents.session.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
  const external=url=>{try{if(['https:','http:'].includes(new URL(url).protocol))shell.openExternal(url)}catch{}};
  window.webContents.setWindowOpenHandler(({url})=>{external(url);return {action:'deny'}});
  window.webContents.on('will-navigate',(event,url)=>{if(!isAppPage(url)){event.preventDefault();external(url)}});
  window.webContents.on('will-attach-webview',event=>event.preventDefault());
  await window.loadFile(path.join(root,'index.html'));
 }).catch(error=>{if(process.env.DAFTAR_TEST_MODE){console.error('Desktop startup failed:',error.message);app.exit(1)}else{dialog.showErrorBox('Daftar','Could not start Daftar or access its data folder.');app.quit()}});
 app.on('before-quit',event=>{if(store&&!quitting){event.preventDefault();quitting=true;security.flush().finally(()=>app.quit())}});
 app.on('window-all-closed',()=>app.quit());
}
