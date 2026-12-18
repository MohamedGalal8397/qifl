'use strict';
// Shared pieces of the desk: language, icons, formatting, dialogs, menus, saving and copying.
const M = window.QiflModel;
const $ = id => document.getElementById(id);

/** Everything the screen knows. `db` is the decrypted public view the vault gave us. */
const S = {
  db: null,
  view: null,
  params: {},
  /** Production re-auth grants, by item id (5 minutes each). */
  tokens: {},
  masarOnline: null,
  lang: document.documentElement.lang === 'en' ? 'en' : 'ar'
};

// ---- Language ----

const t = (ar, en) => (S.lang === 'en' ? en : ar);
const locale = () => (S.lang === 'en' ? 'en-GB' : 'ar-EG-u-nu-latn');

/** Fills [data-t="عربي|English"] in static HTML. */
function translateStatic(root = document) {
  for (const el of root.querySelectorAll('[data-t]')) {
    const [ar, en] = el.dataset.t.split('|');
    el.textContent = t(ar, en);
  }
}

function setLang(lang) {
  S.lang = lang === 'en' ? 'en' : 'ar';
  try {
    localStorage.setItem('qifl.lang', S.lang);
  } catch {}
  document.documentElement.lang = S.lang;
  document.documentElement.dir = S.lang === 'ar' ? 'rtl' : 'ltr';
  translateStatic();
}

function applyTheme(theme) {
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

// ---- Escaping and small formatting ----

const esc = s =>
  String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const num = n => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n);

/** "1,200 EGP · 40 USD", one line per currency when `lines` is set. */
function money(values, lines = false) {
  const parts = Object.entries(values || {})
    .filter(([, n]) => n)
    .map(([c, n]) => `${M.amount(n)} <small>${esc(c)}</small>`);
  return parts.length ? parts.join(lines ? '<br>' : ' · ') : '0';
}

function fmtDate(value, withTime = false) {
  const d = value instanceof Date ? value : new Date(value && value.length === 10 ? value + 'T00:00' : value);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(locale(), withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }).format(d);
}

function fmtTime(value) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat(locale(), { timeStyle: 'short' }).format(d);
}

/** "today", "tomorrow", "in 3 days", "5 days late". */
function whenDue(date) {
  const today = new Date(M.localDate() + 'T00:00'),
    day = new Date(date + 'T00:00');
  const n = Math.round((day - today) / 86400000);
  if (n === 0) return t('النهارده', 'today');
  if (n === 1) return t('بكرة', 'tomorrow');
  if (n === -1) return t('امبارح', 'yesterday');
  if (n > 1) return t(`بعد ${n} يوم`, `in ${n} days`);
  return t(`متأخر ${-n} يوم`, `${-n} days late`);
}

function ago(iso) {
  const ms = Date.now() - Date.parse(iso || '');
  if (!Number.isFinite(ms)) return t('ولا مرة', 'never');
  const days = Math.floor(ms / 86400000);
  if (days < 1) return t('النهارده', 'today');
  if (days === 1) return t('امبارح', 'yesterday');
  if (days < 30) return t(`من ${days} يوم`, `${days} days ago`);
  const months = Math.floor(days / 30);
  if (months < 12) return t(`من ${months} شهر`, `${months} months ago`);
  return t(`من ${Math.floor(months / 12)} سنة`, `${Math.floor(months / 12)} years ago`);
}

/** A soft color for an item's first letter. */
const COLORS = ['c-teal', 'c-indigo', 'c-gold', 'c-pink', 'c-amber', 'c-violet', 'c-blue', 'c-slate'];
const colorOf = s => COLORS[[...String(s || '?')].reduce((h, c) => (h * 31 + c.codePointAt(0)) % 997, 7) % COLORS.length];
const letter = s => esc(([...String(s || '?').trim()][0] || '?').toUpperCase());

// ---- Icons (stroke SVG, drawn by CSS) ----

const ICONS = {
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9"/><path d="M17 6l3 3"/><path d="M15 8l2 2"/>',
  note: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/><rect x="9" y="12" width="7" height="6" rx="1"/><path d="M10.5 12v-1.5a2 2 0 014 0V12"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  bill: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  wallet: '<path d="M3 7h16a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z"/><path d="M3 7l12-4v4"/><circle cx="16.5" cy="13.5" r="1.3"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  masar: '<circle cx="5" cy="18" r="2"/><circle cx="12" cy="6" r="2"/><circle cx="19" cy="15" r="2"/><path d="M6.5 16.5l4-8.5M13.6 7.4l4.2 5.9"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0112 5c6.5 0 10 7 10 7a17 17 0 01-3.2 4.2M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7c1.6 0 3-.4 4.3-1"/><path d="M9.9 9.9a3 3 0 004.2 4.2"/>',
  out: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>',
  back: '<path d="M15 6l-6 6 6 6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>',
  send: '<path d="M4 12l16-8-6 16-3-7z"/><path d="M11 13l9-9"/>',
  split: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>',
  bell: '<path d="M6 16V11a6 6 0 0112 0v5l2 2H4z"/><path d="M10 20a2 2 0 004 0"/>',
  alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17.5v.5"/>',
  refresh: '<path d="M20 11a8 8 0 00-14-4.5L4 9M4 4v5h5"/><path d="M4 13a8 8 0 0014 4.5l2-2.5M20 20v-5h-5"/>',
  file: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/>',
  paste: '<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4V3h6v1M9 10h6M9 14h6"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>',
  folder: '<path d="M3 6h6l2 2h10v11H3z"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'
};
const icon = (name, cls = '') => `<svg class="icon ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;

// ---- Toast ----

function toast(message, action) {
  const box = $('toast');
  box.innerHTML = `<span>${esc(message)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ''}`;
  box.hidden = false;
  if (action) box.querySelector('button').onclick = () => {
    box.hidden = true;
    action.run();
  };
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (box.hidden = true), action ? 7000 : 4200);
}

// ---- Errors from the vault ----

function vaultError(code) {
  const m = {
    wrong_password: t('كلمة السر غلط. راجعها وجرب تاني.', 'Wrong password. Check it and try again.'),
    rate_limited: t('محاولات كتير. استنى شوية وجرب تاني.', 'Too many tries. Wait a little and try again.'),
    locked: t('الخزنة مقفولة.', 'The vault is locked.'),
    vault_exists: t('فيه خزنة على الجهاز ده بالفعل.', 'A vault already exists on this device.'),
    no_vault: t('مفيش خزنة على الجهاز ده.', 'No vault was found on this device.'),
    corrupt: t('الملف ده بايظ أو مش ملف قفل/دفتر.', 'This file is damaged or is not a Qifl/Daftar file.'),
    too_large: t('الخزنة كبيرة قوي على الحفظ.', 'The vault is too large to save.'),
    weak_password: t('استخدم كلمة سر مختلفة، 8 حروف على الأقل.', 'Use a different password of at least 8 characters.'),
    reauth_required: t('أكّد كلمة السر تاني عشان تكمل.', 'Confirm your password again to continue.'),
    stale: t('الخزنة اتغيرت. اقفل الشاشة دي وجرب تاني.', 'The vault changed. Close this and try again.'),
    conflict: t('العنصر ده اتغير في مكان تاني. انسخ اللي كتبته وافتح تاني.', 'This item changed elsewhere. Copy your text, then reopen it.'),
    forbidden: t('الخطوة دي مش متاحة.', 'This action is not available.'),
    invalid_code: t('الكود ده مش صح.', 'That code is not valid.'),
    storage: t('مش قادر أكتب في فولدر البيانات. شوف المساحة والصلاحيات.', 'Could not write to the data folder. Check disk space and permissions.'),
    masar_off: t('مسار مش شغال على الجهاز ده دلوقتي.', 'Masar is not running on this PC right now.'),
    masar_refused: t('مسار رفض الطلب (ممكن حارس الأسرار عنده).', 'Masar refused it (maybe its secrets guard).'),
    secret: t('ده شكله سر، فمش هيطلع لمسار. يتحفظ هنا بس.', 'This looks like a secret, so it stays here and never goes to Masar.'),
    invalid_text: t('النص فاضي أو طويل قوي.', 'The text is empty or too long.')
  };
  return m[code] || code;
}

// ---- Dialogs ----

/**
 * Opens a dialog and resolves with the button's value (or null when closed). `body` is HTML;
 * `onOpen(dialog)` wires it; `submit(values, dialog)` may return false to keep it open.
 * Esc asks before throwing away typed text (B29); Ctrl+S presses the main button.
 */
function modal({ title, body, actions = [], size = '', onOpen, submit, guard = false }) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = `modal ${size}`;
    dialog.innerHTML = `<form method="dialog" novalidate><div class="modal-h"><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="${t('اقفل', 'Close')}">${icon('close')}</button></div><div class="modal-b">${body}</div>${
      actions.length
        ? `<div class="modal-f">${actions
            .map(
              a =>
                `<button type="${a.submit ? 'submit' : 'button'}" class="btn ${a.kind || ''} ${a.start ? 'start' : ''}" value="${esc(a.value ?? '')}" ${a.id ? `id="${a.id}"` : ''}>${a.icon ? icon(a.icon) : ''}${esc(a.label)}</button>`
            )
            .join('')}</div>`
        : ''
    }</form>`;
    document.body.append(dialog);
    const form = dialog.querySelector('form');
    let done = false;
    const snapshot = () => [...form.elements].map(e => (e.type === 'checkbox' ? e.checked : e.value)).join('\u0001');
    let initial = '';
    const finish = value => {
      if (done) return;
      done = true;
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    const dirty = () => guard && snapshot() !== initial;
    const tryClose = async () => {
      if (dirty() && !(await confirmBox(t('تسيب اللي كتبته من غير حفظ؟', 'Discard what you typed?'), { ok: t('سيبه', 'Discard'), danger: true })))
        return;
      finish(null);
    };
    dialog.querySelector('[data-close]').onclick = tryClose;
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      tryClose();
    });
    dialog.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        form.querySelector('button[type=submit]')?.click();
      }
    });
    for (const b of form.querySelectorAll('.modal-f button[type=button]'))
      b.onclick = () => (b.value === 'cancel' ? tryClose() : finish(b.value));
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const button = event.submitter;
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      const values = Object.fromEntries([...form.elements].filter(e => e.name).map(e => [e.name, e.type === 'checkbox' ? e.checked : e.value]));
      if (submit) {
        if (button) button.disabled = true;
        try {
          const result = await submit(values, dialog, button?.value);
          if (result === false) return;
          finish(result === undefined ? values : result);
        } catch (error) {
          toast(vaultError(error.message));
        } finally {
          if (button) button.disabled = false;
        }
      } else finish(button?.value || values);
    });
    dialog.showModal();
    onOpen?.(dialog);
    initial = snapshot();
    (dialog.querySelector('[autofocus]') || dialog.querySelector('.modal-b input, .modal-b textarea, .modal-b select'))?.focus();
  });
}

function confirmBox(message, { ok = t('تمام', 'OK'), danger = false, title = t('متأكد؟', 'Are you sure?') } = {}) {
  return modal({
    title,
    size: 'narrow',
    body: `<p>${esc(message)}</p>`,
    actions: [
      { label: t('لأ', 'Cancel'), value: 'cancel' },
      { label: ok, value: 'yes', kind: danger ? "danger" : "primary", submit: true }
    ]
  }).then(v => v === 'yes' || v?.constructor === Object);
}

/** Asks for the vault password (and the current one, for restore). Resolves with values or null. */
function askPassword(title, { label = t('كلمة سر الخزنة', 'Vault password'), current = false, note = '' } = {}) {
  return modal({
    title,
    size: 'narrow',
    body: `${note ? `<p class="muted">${esc(note)}</p>` : ''}<label class="f">${esc(label)}<input class="field ltr" name="password" type="password" required autocomplete="off" autofocus></label>${
      current ? `<label class="f">${t('كلمة سر الخزنة الحالية', 'Current vault password')}<input class="field ltr" name="current" type="password" required autocomplete="off"></label>` : ''
    }`,
    actions: [
      { label: t('إلغاء', 'Cancel'), value: 'cancel' },
      { label: t('كمّل', 'Continue'), kind: 'primary', submit: true }
    ]
  });
}

// ---- A small menu under a button ----

function openMenu(anchor, items) {
  document.querySelector('.menu')?.remove();
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = items
    .filter(Boolean)
    .map((it, i) => (it === '-' ? '<hr>' : `<button type="button" role="menuitem" data-i="${i}" class="${it.danger ? 'danger' : ''}">${it.icon ? icon(it.icon) : ''}<span>${esc(it.label)}</span></button>`))
    .join('');
  document.body.append(menu);
  const list = items.filter(Boolean);
  const r = anchor.getBoundingClientRect();
  const w = menu.offsetWidth,
    h = menu.offsetHeight;
  const rtl = document.documentElement.dir === 'rtl';
  let x = rtl ? r.left : r.right - w;
  x = Math.max(8, Math.min(innerWidth - w - 8, x));
  let y = r.bottom + 4;
  if (y + h > innerHeight - 8) y = Math.max(8, r.top - h - 4);
  menu.style.left = x + 'px';
  menu.style.top = y + 'px';
  const close = () => {
    menu.remove();
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', key, true);
  };
  const outside = e => {
    if (!menu.contains(e.target)) close();
  };
  const key = e => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
      anchor.focus();
    }
  };
  setTimeout(() => {
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', key, true);
  });
  menu.onclick = e => {
    const b = e.target.closest('button[data-i]');
    if (!b) return;
    close();
    list[Number(b.dataset.i)].run();
  };
  menu.querySelector('button')?.focus();
}

// ---- Saving ----

let writeQueue = Promise.resolve();
let commitQueue = Promise.resolve();

function setSaveState(state) {
  const el = $('saveState');
  if (!el) return;
  el.dataset.state = state;
  el.querySelector('span').textContent =
    state === 'saving' ? t('بيحفظ…', 'Saving…') : state === 'failed' ? t('ماتحفظش، اعمل نسخة احتياطية', 'Not saved: make a backup') : t('محفوظة ومتشفّرة', 'Saved, encrypted');
}

function save() {
  const snapshot = structuredClone(S.db);
  setSaveState('saving');
  const task = writeQueue.then(async () => {
    const result = await desktopVault.write(snapshot, S.tokens);
    if (S.db) S.db = result;
  });
  writeQueue = task.catch(() => {});
  return task.then(
    () => setSaveState('saved'),
    error => {
      setSaveState('failed');
      throw error;
    }
  );
}

/** Applies a change to the vault; on failure the screen goes back to how it was. */
function commit(change) {
  const task = commitQueue.then(async () => {
    const previous = structuredClone(S.db);
    try {
      change(S.db);
      await save();
      App.refresh();
      return true;
    } catch (error) {
      S.db = previous;
      toast(vaultError(error.message));
      App.refresh();
      return false;
    }
  });
  commitQueue = task.catch(() => {});
  return task;
}

async function settle() {
  await commitQueue;
  await writeQueue;
}

const settings = () => (S.db.settings ||= { defaultPrivacyMode: 'OFF' });
const masarSettings = () => (settings().masar ||= { enabled: false, port: 8787, places: { projects: [], environments: [] } });

// ---- Copying ----

async function copySecret(value, id) {
  if (!value) return toast(t('مفيش حاجة تتنسخ.', 'Nothing to copy.'));
  try {
    const { seconds } = await desktopVault.copySecret(value, id);
    toast(t(`اتنسخ. هيتمسح من الحافظة بعد ${seconds} ثانية ومش هيظهر في Win+V.`, `Copied. Cleared in ${seconds} seconds, and kept out of Win+V.`));
  } catch (error) {
    toast(vaultError(error.message));
  }
}

async function copyText(value, what = '') {
  try {
    await desktopVault.copyText(value);
    toast(what ? t(`اتنسخ ${what}`, `Copied ${what}`) : t('اتنسخ', 'Copied'));
  } catch (error) {
    toast(vaultError(error.message));
  }
}

// ---- Production accounts: confirm the password, then the full item for 5 minutes ----

async function unlockProduction(id) {
  const values = await askPassword(t('حساب Production', 'Production account'), {
    note: t('الحساب ده محمي. أكّد كلمة سر الخزنة عشان يظهر لمدة 5 دقايق.', 'This account is protected. Confirm the vault password to show it for 5 minutes.')
  });
  if (!values) return null;
  try {
    const grant = await desktopVault.reauthenticate({ id, password: values.password });
    S.tokens[id] = grant.token;
    const { entry } = await desktopVault.reveal({ id, token: grant.token });
    setTimeout(() => delete S.tokens[id], Math.max(0, grant.expiresAt - Date.now()));
    return entry;
  } catch (error) {
    toast(vaultError(error.message));
    return null;
  }
}

/** The full entry, asking for the password first when it is a locked Production account. */
async function fullEntry(id) {
  const e = S.db.entries.find(x => x.id === id);
  if (!e) return null;
  if (!e.lockedProduction) return e;
  if (S.tokens[id]) {
    try {
      return (await desktopVault.reveal({ id, token: S.tokens[id] })).entry;
    } catch {
      delete S.tokens[id];
    }
  }
  return unlockProduction(id);
}

// ---- Bits of markup used by every view ----

function cardHead({ iconName, color = 'c-brand', title, sub = '', count, actions = '' }) {
  return `<div class="card-h"><span class="tile ${color}">${icon(iconName)}</span><div class="title"><h2>${esc(title)}${count ? `<span class="count-pill">${num(count)}</span>` : ''}</h2>${sub ? `<p>${sub}</p>` : ''}</div>${actions}</div>`;
}

const quiet = text => `<p class="quiet">${esc(text)}</p>`;

const ENVIRONMENTS = ['Personal', 'Development', 'Staging', 'Production'];
const envLabel = env =>
  ({ Personal: t('شخصي', 'Personal'), Development: 'Development', Staging: 'Staging', Production: 'Production' })[env] || env || '';
const envBadge = env => (env ? `<span class="badge ${/^prod/i.test(env) ? 'bad' : ''}">${esc(envLabel(env))}</span>` : '');

const NOTE_LABELS = {
  recovery: ['أكواد استرداد', 'Recovery codes'],
  apikey: ['مفتاح API', 'API key'],
  license: ['رخصة', 'License'],
  text: ['نص حر', 'Free text'],
  other: ['ملاحظة قديمة', 'Old note'],
  query: ['Query (هيروح مسار)', 'Query (moves to Masar)'],
  task: ['مهمة (هتروح مسار)', 'Task (moves to Masar)']
};
const noteLabel = type => t(...(NOTE_LABELS[type] || NOTE_LABELS.text));
const noteIcon = type => ({ recovery: 'shield', apikey: 'key', license: 'file', text: 'note' })[type] || 'note';

window.addEventListener('DOMContentLoaded', () => translateStatic());

/** Screens that open in the middle (filled by views-*.js) and the actions their buttons call. */
const Views = {};
const Act = {};
/** Text the auto-lock keeps when an editor is open: set by the editor, cleared when it closes. */
S.draft = null;
