const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('scratchVault',{
 read:()=>ipcRenderer.invoke('scratch:read'),
 change:request=>ipcRenderer.invoke('scratch:change',request),
 onChange:callback=>{ipcRenderer.on('vault:changed',callback);return ()=>ipcRenderer.removeListener('vault:changed',callback)},
 onSelect:callback=>ipcRenderer.on('scratch:select',(_event,id)=>callback(id))
});
