const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('desktopVault',{
 unlock:password=>ipcRenderer.invoke('vault:unlock',password),
 lock:()=>ipcRenderer.invoke('vault:lock'),
 configure:options=>ipcRenderer.invoke('vault:configure',options),
 requestReset:code=>ipcRenderer.invoke('vault:request-reset',code),
 reset:options=>ipcRenderer.invoke('vault:reset',options),
 restore:(text,password)=>ipcRenderer.invoke('vault:restore',text,password),
 read:()=>ipcRenderer.invoke('vault:read'),
 write:(text,tokens)=>ipcRenderer.invoke('vault:write',text,tokens),
 reauthenticate:options=>ipcRenderer.invoke('vault:reauthenticate',options),
 reveal:options=>ipcRenderer.invoke('vault:reveal',options),
 export:password=>ipcRenderer.invoke('vault:export',password),
 openScratch:id=>ipcRenderer.invoke('scratch:open',id),
 scratchRead:()=>ipcRenderer.invoke('scratch:read'),
 scratchChange:request=>ipcRenderer.invoke('scratch:change',request),
 onChange:callback=>{ipcRenderer.on('vault:changed',callback);return ()=>ipcRenderer.removeListener('vault:changed',callback)},
 info:()=>ipcRenderer.invoke('vault:info'),
 openFolder:()=>ipcRenderer.invoke('vault:open-folder'),
 workspaceFiles:()=>ipcRenderer.invoke('vault:workspace-files')
});
