'use strict';
(()=>{
 if(window.desktopVault||!['http:','https:'].includes(location.protocol))return;
 let promptEvent=null;
 const button=document.createElement('button');button.id='installApp';button.type='button';button.className='ghost';button.textContent='Install App';button.disabled=true;
 const help=document.createElement('button');help.id='installHelp';help.type='button';help.className='ghost';help.textContent='Install help';
 document.querySelector('.header-actions').append(button,help);
 const installed=()=>matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
 if(installed()){button.hidden=true;help.hidden=true}
 window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();promptEvent=event;if(!installed()){button.disabled=false;button.hidden=false}});
 button.onclick=async()=>{if(!promptEvent)return;button.disabled=true;const event=promptEvent;promptEvent=null;try{await event.prompt();const choice=await event.userChoice;if(choice.outcome==='accepted')toast('Installation requested. Your browser will confirm when it is installed.')}catch{toast('Use your browser menu to install this app if supported.')}};
 window.addEventListener('appinstalled',()=>{button.hidden=true;help.hidden=true;promptEvent=null;toast('App installed')});
 help.onclick=()=>{const d=el('dialog','<h2>Install Daftar</h2><p>In a compatible browser, use the address-bar install icon or the browser menu’s Install app / Add to Dock / Add to Home Screen option. The Install App button becomes available when your browser offers its prompt.</p><p>Use HTTPS or localhost. For this local server, keep Start.bat running. Installation does not move your vault between browsers or provide cloud sync.</p><p>Electron desktop-only security, including Production re-authentication and duress, is not added to a browser vault by PWA installation.</p><button>Close</button>');d.querySelector('button').onclick=()=>{d.close();d.remove()};d.showModal()};
 // Intentionally no service worker: no offline cache of the import token, private data or API responses.
})();
