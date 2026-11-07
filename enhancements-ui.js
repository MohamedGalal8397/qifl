'use strict';
// Keep privileged Production content out of the ordinary renderer data model.
const originalOpenEntry = openEntry;
let credentialTimer, credentialExpiry;
openEntry = async function (id, kind, record) {
  const entry = db.entries.find(e => e.id === id),
    production =
      entry?.kind === 'credential' &&
      ['production', 'prod'].includes(String(entry.environment).toLowerCase());
  if (!production) return originalOpenEntry(id, kind, record);
  formDialog(
    'Re-authenticate for Production',
    input('password', 'Current password', '', 'password', true) +
      '<p>Access lasts five minutes. Only this credential will be revealed.</p>',
    async values => {
      const grant = await desktopVault.reauthenticate({ id, password: values.password }),
        result = await desktopVault.reveal({ id, token: grant.token });
      credentialTokens[id] = grant.token;
      originalOpenEntry(id, kind, result.entry);
      clearTimeout(credentialTimer);
      const remaining = Math.max(0, result.expiresAt - Date.now());
      credentialTimer = setTimeout(
        () => toast('Production access ends in 30 seconds. Save your changes now.'),
        Math.max(0, remaining - 30000)
      );
      credentialExpiry = setTimeout(() => {
        delete credentialTokens[id];
        if ($('entryId').value === id) {
          $('secret').value = '';
          toast('Production access ended. Your other edits are kept; re-authenticate to save them.');
        }
      }, remaining);
      return true;
    }
  );
};
const wipeCredential = () => {
  clearTimeout(credentialTimer);
  clearTimeout(credentialExpiry);
  for (const id of Object.keys(credentialTokens)) delete credentialTokens[id];
  $('entryForm').reset();
};
$('editor').addEventListener('close', () => {
  if (!$('editor').open) wipeCredential();
});
async function copySecret(value) {
  if (!value) return;
  try {
    const { seconds } = await desktopVault.copySecret(value);
    toast(language === 'en' ? `Copied. It will be cleared in ${seconds} seconds.` : `اتنسخ، وهيتمسح بعد ${seconds} ثانية.`);
  } catch (error) {
    toast(errorText(error.message));
  }
}
function setSecretVisible(visible) {
  $('secret').type = visible ? 'text' : 'password';
  $('revealSecret').textContent = visible ? 'إخفاء' : 'إظهار';
}
$('revealSecret').onclick = () => setSecretVisible($('secret').type === 'password');
$('copySecret').onclick = () => copySecret($('secret').value);
$('copyUsername').onclick = () => copySecret($('username').value);
$('generateSecret').onclick = async () => {
  $('secret').value = await desktopVault.generatePassword(20);
  setSecretVisible(true);
};
$('editor').addEventListener('close', () => {
  if (!$('editor').open) setSecretVisible(false);
});
$('list').addEventListener('click', event => {
  const button = event.target.closest('[data-copy]');
  if (button) copySecret(db.entries.find(e => e.id === button.dataset.copy)?.secret);
});
async function copyText(value) {
  if (!value) return;
  try {
    await desktopVault.copyText(value);
    toast('اتنسخ.');
  } catch (error) {
    toast(errorText(error.message));
  }
}
$('list').addEventListener('click', event => {
  const text = event.target.closest('[data-copy-text]');
  const user = event.target.closest('[data-copy-user]');
  if (text) copyText(db.entries.find(e => e.id === text.dataset.copyText)?.body);
  if (user) copyText(db.entries.find(e => e.id === user.dataset.copyUser)?.username);
});
function deleteProduction(id) {
  formDialog(
    'Delete Production credential',
    input('password', 'Current password', '', 'password', true) +
      '<p>This removes the credential permanently.</p>',
    async values => {
      const grant = await desktopVault.reauthenticate({ id, password: values.password });
      credentialTokens[id] = grant.token;
      const done = await commit(() => {
        db.entries = db.entries.filter(e => e.id !== id);
      });
      delete credentialTokens[id];
      return done;
    }
  );
}
// Called when the app is about to lock itself, so typed text is not lost.
desktopVault.onAutoLock(async () => {
  const draft = unsavedDraft();
  if (draft) {
    if (draft.id === undefined) delete draft.id;
    await commit(() => {
      db.formDraft = draft;
    });
  }
  await commitQueue;
  await writeQueue;
  wipeCredential();
  await desktopVault.lockAll();
});
async function refreshFromVault() {
  if (!db) return;
  db = await desktopVault.read();
  F.migrate(db);
  render();
}
desktopVault.onChange(() => {
  const task = commitQueue.then(refreshFromVault);
  commitQueue = task.catch(() => {});
});
function openScratchWindow(id = '') {
  desktopVault.openScratch(id).catch(error => toast(errorText(error.message)));
}
function scratchEdit(id) {
  openScratchWindow(id);
}
async function newScratch() {
  try {
    await commitQueue;
    const before = new Set(db.scratchpads.map(e => e.id));
    const state = await desktopVault.scratchChange({ action: 'create', folderId: folderFilter });
    await refreshFromVault();
    openScratchWindow(state.scratchpads.find(e => !before.has(e.id))?.id || '');
  } catch (error) {
    toast(errorText(error.message));
  }
}
const beforeEnhancedRender = render;
render = function () {
  beforeEnhancedRender();
  if (db) $('search').placeholder = tr(view === 'expenses' ? 'ابحث في المصروفات' : 'ابحث في المحفوظات');
};
$('nav').addEventListener('click', event => {
  if (event.target.closest('[data-view="scratchpad"]')) openScratchWindow();
});
const lockNotebook = $('lock').onclick;
$('lock').onclick = async () => {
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
