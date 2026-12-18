'use strict';
// The only route from the UI to the vault. Every call runs in the Rust process.
(() => {
  const { invoke } = window.__TAURI__.core;
  const { listen } = window.__TAURI__.event;
  const call = async (command, args) => {
    try {
      return await invoke(command, args);
    } catch (error) {
      throw Error(String(error));
    }
  };

  window.desktopVault = {
    status: () => call('status'),
    create: password => call('create', { password }),
    unlock: password => call('unlock', { password }),
    importLegacy: password => call('import_legacy', { password }),
    lockAll: () => call('lock_all'),
    read: () => call('read'),
    write: (data, tokens) => call('save', { data, tokens }),
    reauthenticate: ({ id, password }) => call('reauthenticate', { id, password }),
    reveal: ({ id, token }) => call('reveal', { id, token }),
    changePassword: (current, next, code) => call('change_password', { current, next, code }),
    newRecoveryCode: password => call('new_recovery_code', { password }),
    recover: (code, password, phoneCode) => call('recover', { code, password, phoneCode }),
    setDuress: (password, duress) => call('set_duress', { password, duress }),
    disableDuress: password => call('disable_duress', { password }),
    exportBackup: (password, code, name) => call('export_backup', { password, code, name }),
    exportMasar: (password, name) => call('export_masar', { password, name }),
    removeMoved: password => call('remove_moved', { password }),
    restore: (text, password, current) => call('restore', { text, password, current }),
    copySecret: (value, id) => call('copy_secret', { value, id: id || null }),
    copyText: value => call('copy_text', { value }),
    pasteText: () => call('paste_text'),
    generatePassword: length => call('generate_password', { length }),
    openFolder: () => call('open_folder'),
    openUrl: url => call('open_url', { url }),
    setCaptureProtection: enabled => call('set_capture_protection', { enabled }),
    setProtocol: enabled => call('set_protocol', { enabled }),
    takeDeepLink: () => call('take_deep_link'),
    masar: {
      status: port => call('masar_status', { port }),
      inbox: (port, text) => call('masar_inbox', { port, text }),
      reminder: (port, title, every, first, id) => call('masar_reminder', { port, title, every, first, id }),
      task: (port, title) => call('masar_task', { port, title }),
      places: port => call('masar_places', { port })
    },
    onLocked: callback => listen('vault:locked', callback),
    onAutoLock: callback => listen('vault:auto-lock', callback),
    onQuickCapture: callback => listen('app:quick-capture', callback),
    onDeepLink: callback => listen('app:deep-link', callback)
  };

  // Anything the user does here postpones auto-lock. Reported at most every 15 seconds.
  let lastTouch = 0;
  const activity = () => {
    if (Date.now() - lastTouch < 15000) return;
    lastTouch = Date.now();
    call('touch').catch(() => {});
  };
  for (const name of ['pointerdown', 'pointermove', 'keydown', 'wheel'])
    window.addEventListener(name, activity, { capture: true, passive: true });

  // This is an app, not a browser page: no reload, source view, print or developer shortcuts.
  document.addEventListener('keydown', event => {
    const key = event.key.toLowerCase(),
      ctrl = event.ctrlKey || event.metaKey;
    const blocked =
      key === 'f5' ||
      key === 'f12' ||
      (ctrl && ['r', 'u', 'p', 'g', 'j'].includes(key)) ||
      (ctrl && event.shiftKey && ['i', 'c'].includes(key));
    if (blocked) event.preventDefault();
  });
  document.addEventListener('contextmenu', event => {
    if (!event.target.closest?.('input, textarea')) event.preventDefault();
  });

  // Links always open in the user's own browser, never inside the app.
  document.addEventListener('click', event => {
    const link = event.target.closest?.('a[target="_blank"]');
    if (!link) return;
    event.preventDefault();
    call('open_url', { url: link.href }).catch(() => {});
  });
})();
