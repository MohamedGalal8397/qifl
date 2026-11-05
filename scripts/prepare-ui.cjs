// Copies only the shipped UI files; nothing else in the project can reach the bundle.
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),out=path.join(root,'dist-ui');
const files=['index.html','scratchpad.html','bridge.js','app.js','features-model.js','features-ui.js','enhancements-ui.js','privacy.js','scratchpad.js','scratchpad-page.js','i18n.js','style.css','workspace.css','icons/icon-192.png','icons/icon-512.png'];
fs.rmSync(out,{recursive:true,force:true});
for(const f of files){const target=path.join(out,f);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(root,f),target)}
console.log('UI prepared:',files.length,'files');
