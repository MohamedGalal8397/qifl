'use strict';
// Keep privileged Production content out of the ordinary renderer data model.
const originalOpenEntry = openEntry;
let credentialTimer;
openEntry = async function (id, kind) {
  const entry = db.entries.find(e => e.id === id),
    production =
      entry?.kind === 'credential' &&
      ['production', 'prod'].includes(String(entry.environment).toLowerCase());
  if (!production) return originalOpenEntry(id, kind);
  if (!window.desktopVault) {
    toast(
      'Production credentials require backend re-authentication in the Electron desktop app. Export this browser vault and restore it there.'
    );
    return;
  }
  formDialog(
    'Re-authenticate for Production',
    input('password', 'Current password', '', 'password', true) +
      '<p>Access expires after one minute. Only this credential will be revealed.</p>',
    async values => {
      const grant = await desktopVault.reauthenticate({ id, password: values.password }),
        result = await desktopVault.reveal({ id, token: grant.token });
      credentialTokens[id] = grant.token;
      originalOpenEntry(id, kind, result.entry);
      clearTimeout(credentialTimer);
      credentialTimer = setTimeout(
        () => {
          delete credentialTokens[id];
          if ($('entryId').value === id) {
            $('entryForm').reset();
            $('editor').close();
            toast('Production access expired. Re-authenticate to view it again.');
          }
        },
        Math.max(0, result.expiresAt - Date.now())
      );
      return true;
    }
  );
};
const wipeCredential = () => {
  clearTimeout(credentialTimer);
  for (const id of Object.keys(credentialTokens)) delete credentialTokens[id];
  $('entryForm').reset();
};
$('editor').addEventListener('close', wipeCredential);
// Redaction after saving also ensures that search and list responses remain masked.
const originalEntrySubmit = $('entryForm').onsubmit;
$('entryForm').onsubmit = async e => {
  if (
    !window.desktopVault &&
    $('kind').value === 'credential' &&
    ['production', 'prod'].includes($('environment').value.toLowerCase())
  ) {
    e.preventDefault();
    toast('Use the Electron desktop app for Production credentials with backend re-authentication.');
    return;
  }
  await originalEntrySubmit(e);
};

async function refreshDesktopData() {
  if (!window.desktopVault || !db || !key) return;
  const envelope = JSON.parse(await desktopVault.read());
  if (!envelope.data) return;
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: unb64(envelope.iv) },
    key,
    unb64(envelope.data)
  );
  db = JSON.parse(new TextDecoder().decode(plain));
  migrateSections(db);
  F.migrate(db);
  render();
}
const scratchAdapter = {
  read: async () => {
    if (!db) throw Error('Unlock the main notebook first');
    return window.desktopVault ? desktopVault.scratchRead() : F.scratchState(db);
  },
  change: async request => {
    if (!db) throw Error('Unlock the main notebook first');
    if (window.desktopVault) {
      await commitQueue;
      const state = await desktopVault.scratchChange(request);
      await refreshDesktopData();
      return state;
    }
    if (
      !(await commit(() => F.scratchChange(db, request, () => crypto.randomUUID(), new Date().toISOString())))
    )
      throw Error(commit.lastError || 'Unable to save. Please retry.');
    broadcastScratch();
    return F.scratchState(db);
  },
  onChange: callback => {
    scratchListeners.add(callback);
    return () => scratchListeners.delete(callback);
  }
};
let scratchWindow = null,
  scratchPort = null,
  childDirty = false,
  inlineScratch = null;
const scratchListeners = new Set();
function broadcastScratch() {
  scratchPort?.postMessage({ type: 'changed' });
  scratchListeners.forEach(f => f());
}
window.desktopVault?.onChange(() => {
  const task = commitQueue.then(async () => {
    if (db) await refreshDesktopData();
    broadcastScratch();
  });
  commitQueue = task.catch(() => {});
});
function openScratchWindow(id = '') {
  if (window.desktopVault) {
    desktopVault.openScratch(id).catch(error => toast(error.message));
    return;
  }
  if (scratchWindow && !scratchWindow.closed) {
    scratchWindow.focus();
    if (id) scratchPort?.postMessage({ type: 'select', id });
    return;
  }
  scratchWindow = window.open(
    'scratchpad.html' + (id ? '#' + encodeURIComponent(id) : ''),
    'daftar-scratch',
    'popup,width=1100,height=850,resizable=yes,scrollbars=yes'
  );
  if (!scratchWindow) {
    const dialog = el(
      'dialog',
      '<h2>Popup blocked</h2><p>Your browser blocked the new Scratchpad window.</p><button class="primary">Open full-page Scratchpad here</button><button class="ghost">Cancel</button>'
    );
    dialog.querySelector('.primary').onclick = () => {
      dialog.close();
      dialog.remove();
      location.hash = 'scratchpad';
      showInlineScratch();
    };
    dialog.querySelector('.ghost').onclick = () => {
      dialog.close();
      dialog.remove();
    };
    dialog.showModal();
  }
}
window.addEventListener('message', async event => {
  if (
    event.source !== scratchWindow ||
    event.origin !== location.origin ||
    event.data?.type !== 'daftar:scratch-connect' ||
    !db
  )
    return;
  try {
    if (new URL(scratchWindow.location.href).pathname !== new URL('scratchpad.html', location.href).pathname)
      return;
  } catch {
    return;
  }
  scratchPort?.close();
  const channel = new MessageChannel();
  scratchPort = channel.port1;
  scratchPort.onmessage = async e => {
    const { id, action, request } = e.data || {};
    if (action === 'dirty') {
      childDirty = !!e.data.value;
      return;
    }
    try {
      if (!db) throw Error('Notebook is locked');
      const result =
        action === 'read'
          ? await scratchAdapter.read()
          : action === 'change'
            ? await scratchAdapter.change(request)
            : (() => {
                throw Error('Unsupported request');
              })();
      scratchPort.postMessage({ id, result });
    } catch (error) {
      scratchPort.postMessage({ id, error: error.message });
    }
  };
  scratchWindow.postMessage(
    { type: 'daftar:scratch-port' },
    location.origin === 'null' ? '*' : location.origin,
    [channel.port2]
  );
});
async function showInlineScratch() {
  if (!db || inlineScratch) return;
  inlineScratch = { flush: async () => true };
  document.body.classList.add('scratch-inline');
  let root = $('inlineScratch');
  if (!root) {
    root = document.createElement('div');
    root.id = 'inlineScratch';
    $('app').append(root);
  }
  root.hidden = false;
  inlineScratch = await mountScratchpad(
    root,
    {
      ...scratchAdapter,
      focusMain: () => {
        document.body.classList.remove('scratch-inline');
        root.hidden = true;
        location.hash = '';
        inlineScratch = null;
        render();
      }
    },
    ''
  );
}
window.addEventListener('hashchange', () => {
  if (location.hash === '#scratchpad') showInlineScratch();
});
const beforeEnhancedRender = render;
render = function () {
  beforeEnhancedRender();
  if (db) {
    $('search').placeholder = view === 'expenses' ? 'Title, category or notes' : 'Search saved items';
    if (location.hash === '#scratchpad') showInlineScratch();
  }
};
// Open and new-note actions lead to the same dedicated editor and existing collections.
scratchEdit = id => openScratchWindow(id);
newScratch = () => openScratchWindow();
$('nav').addEventListener('click', event => {
  if (event.target.closest('[data-view="scratchpad"]')) openScratchWindow();
});
window.addEventListener('beforeunload', event => {
  if (childDirty) {
    event.preventDefault();
    event.returnValue = '';
  }
  scratchPort?.postMessage({ type: 'lock' });
});
const lockNotebook = $('lock').onclick;
$('lock').onclick = async () => {
  if (childDirty) {
    toast('Save the Scratchpad window before locking the notebook.');
    scratchWindow?.focus();
    return;
  }
  if (inlineScratch && !(await inlineScratch.flush())) return;
  scratchPort?.postMessage({ type: 'lock' });
  wipeCredential();
  await lockNotebook();
};

// Mobile navigation keeps all sections reachable without horizontal page scrolling.
const menu = document.createElement('button');
menu.id = 'mobileMenu';
menu.type = 'button';
menu.className = 'ghost';
menu.textContent = 'Menu';
menu.setAttribute('aria-controls', 'nav');
menu.setAttribute('aria-expanded', 'false');
document.querySelector('.brand').after(menu);
menu.onclick = () => {
  const expanded = menu.getAttribute('aria-expanded') !== 'true';
  menu.setAttribute('aria-expanded', String(expanded));
  document.body.classList.toggle('menu-open', expanded);
};
$('nav').addEventListener('click', () => {
  document.body.classList.remove('menu-open');
  menu.setAttribute('aria-expanded', 'false');
});
const privacyButton = document.createElement('button');
privacyButton.id = 'privacyButton';
privacyButton.className = 'ghost';
privacyButton.type = 'button';
privacyButton.textContent = 'Page privacy';
document.querySelector('.header-actions').prepend(privacyButton);
privacyButton.onclick = () => window.pagePrivacy.open();
window.pagePrivacy.configure({
  isUnlocked: () => !!db,
  saveDefault: async mode => {
    if (!(await commit(() => (db.settings.defaultPrivacyMode = mode))))
      throw Error('Could not save privacy preference');
    return true;
  }
});
