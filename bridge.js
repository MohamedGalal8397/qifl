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

  const messages = {
    wrong_password: 'Wrong password. Check it and try again.',
    rate_limited: 'Too many attempts. Wait a little and try again.',
    locked: 'The notebook is locked.',
    vault_exists: 'A notebook already exists on this device.',
    no_vault: 'No notebook was found on this device.',
    corrupt: 'This file is damaged or is not a Daftar file.',
    too_large: 'The notebook is too large to save.',
    weak_password: 'Use a different password of at least 8 characters.',
    reauth_required: 'Confirm your password again to continue.',
    stale: 'The notebook changed. Close this form and try again.',
    conflict: 'This item changed in another window. Your draft is still here: copy it, then refresh.',
    forbidden: 'This action is not available.',
    invalid_code: 'That code is not valid.',
    storage: 'Could not write to the data folder. Check disk space and permissions.'
  };
  window.vaultError = code => messages[code] || code;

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
    restore: (text, password, current) => call('restore', { text, password, current }),
    openFolder: () => call('open_folder'),
    openUrl: url => call('open_url', { url }),
    openScratch: id => call('scratch_open', { id }),
    scratchRead: () => call('scratch_read'),
    scratchChange: request => call('scratch_change', { request }),
    onChange: callback => listen('vault:changed', callback),
    onLocked: callback => listen('vault:locked', callback),
    onScratchKept: callback => listen('scratch:kept', callback)
  };

  window.scratchVault = {
    read: () => call('scratch_read'),
    change: request => call('scratch_change', { request }),
    ready: () => call('scratch_ready'),
    close: () => call('scratch_close'),
    keepOpen: () => call('scratch_keep'),
    focusMain: () => call('focus_main'),
    onChange: callback => listen('vault:changed', callback),
    onSelect: callback => listen('scratch:select', event => callback(event.payload)),
    onClosing: callback => listen('scratch:closing', callback)
  };

  // Links always open in the user's own browser, never inside the app.
  document.addEventListener('click', event => {
    const link = event.target.closest?.('a[target="_blank"]');
    if (!link) return;
    event.preventDefault();
    call('open_url', { url: link.href }).catch(() => {});
  });
})();
