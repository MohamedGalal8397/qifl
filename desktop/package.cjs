const {packager}=require('@electron/packager');
// Explicit allowlist: never bundle workspace notes, test profiles, or vault data.
const allowed=/^\/(package\.json|index\.html|app\.js|features-model\.js|features-ui\.js|enhancements-ui\.js|privacy\.js|scratchpad\.js|scratchpad-page\.js|scratchpad\.html|workspace\.css|install\.js|manifest\.webmanifest|icons(?:/icon-(192|512)\.png)?|i18n\.js|style\.css|desktop(?:\/(main|preload|scratch-preload|storage|security)\.cjs)?)$/;
const path=require('node:path'),fs=require('node:fs');
const archiveDirectory=path.resolve(__dirname,'../.runtime');
packager({dir:path.resolve(__dirname,'..'),name:'Daftar',platform:'win32',arch:'x64',electronVersion:'44.3.0',...(fs.existsSync(path.join(archiveDirectory,'electron-v44.3.0-win32-x64.zip'))?{electronZipDir:archiveDirectory}:{}),out:'release/daftar-v1.2',overwrite:true,asar:true,prune:true,ignore:file=>!!file&&!allowed.test(file.replaceAll('\\','/'))}).then(paths=>console.log('Desktop app built:',paths.join(', '))).catch(e=>{console.error(e.message);process.exitCode=1});
