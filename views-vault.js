'use strict';
// The vault itself: accounts, secure notes, favourites, and splitting a pasted accounts file.

const accounts = () => S.db.entries.filter(e => e.kind === 'credential');
const secureNotes = () => S.db.entries.filter(e => e.kind === 'note');
const HEALTH = {
  old: () => t('قديمة (أكتر من سنة)', 'Old (over a year)'),
  reused: () => t('متكررة', 'Reused'),
  weak: () => t('ضعيفة', 'Weak')
};

function healthBadges(issues = []) {
  return issues.map(i => `<span class="badge warn">${esc(HEALTH[i]())}</span>`).join('');
}

// ---- One account row ----

function accountRow(e, health) {
  const url = M.safeUrl(e.url);
  const issues = health.get(e.id);
  const sub = [
    e.username && !e.imported ? `<span class="ltr" data-user-content>${esc(e.username)}</span>` : '',
    e.imported ? `<span>${t('ملف مستورد', 'Imported file')}</span>` : '',
    url ? `<span class="ltr">${esc(M.hostOf(url))}</span>` : '',
    envBadge(e.environment),
    e.lockedProduction ? `<span class="badge bad">${icon('lock')}${t('محمي', 'Protected')}</span>` : '',
    e.masarProject ? `<span class="badge masar">${esc(e.masarProject)}${e.masarEnv ? ' · ' + esc(e.masarEnv) : ''}</span>` : '',
    healthBadges(issues)
  ].join('');
  const id = esc(e.id);
  return `<div class="item clickable ${S.params.focus === e.id ? 'highlight' : ''}" data-act="editAccount" data-id="${id}">
    <span class="tile letter ${colorOf(e.title)}">${letter(e.title)}</span>
    <div class="grow"><b data-user-content dir="auto">${esc(e.title || t('بدون اسم', 'Untitled'))}</b><div class="sub">${sub}</div></div>
    <div class="actions">
      ${e.username && !e.imported ? `<button class="icon-btn" data-act="copyUser" data-id="${id}" title="${t('انسخ اليوزر', 'Copy user')}">${icon('user')}</button>` : ''}
      ${e.secret || e.lockedProduction ? `<button class="icon-btn" data-act="copyPass" data-id="${id}" title="${t('انسخ الباسورد', 'Copy password')}">${icon('copy')}</button>` : ''}
      ${url ? `<a class="icon-btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="${t('افتح', 'Open')}">${icon('out')}</a>` : ''}
      <button class="icon-btn ${e.favorite ? 'on' : ''}" data-act="star" data-id="${id}" aria-pressed="${!!e.favorite}" title="${t('مفضلة', 'Favourite')}">${icon('star')}</button>
      <button class="icon-btn" data-act="accountMenu" data-id="${id}" title="${t('أكتر', 'More')}">${icon('more')}</button>
    </div></div>`;
}

const searchKeys = e => [e.title, e.username, e.url, e.environment, e.masarProject, e.imported ? '' : e.body].join(' ').toLowerCase();

Views.accounts = {
  icon: 'key',
  color: 'c-teal',
  title: () => t('الحسابات', 'Accounts'),
  sub: () => t('اليوزر والباسورد واللينك لكل حساب', 'User, password and link for each account'),
  count: () => accounts().length,
  actions: () =>
    `<button class="btn small" data-act="splitAccounts">${icon('split')}${t('قسّم ملف حسابات', 'Split an accounts file')}</button><button class="btn primary small" data-act="newAccount">${icon('plus')}${t('حساب جديد', 'New account')}</button>`,
  toolbar: p => {
    const health = M.passwordHealth(S.db.entries);
    const envs = ['', ...ENVIRONMENTS];
    return `<div class="toolbar"><input class="field search" type="search" data-filter="q" value="${esc(p.q || '')}" placeholder="${t('دوّر بالاسم أو اليوزر أو اللينك', 'Search by name, user or link')}">
      <div class="chips">${envs.map(env => `<button class="chip" data-filter-chip="env" data-value="${env}" aria-pressed="${(p.env || '') === env}">${env ? esc(envLabel(env)) : t('الكل', 'All')}</button>`).join('')}
      <button class="chip" data-filter-chip="health" data-value="${p.health ? '' : '1'}" aria-pressed="${!!p.health}">${icon('alert')}${t('محتاجة تتغير', 'Needs a change')} (${num(health.size)})</button></div></div>`;
  },
  list: p => {
    const health = M.passwordHealth(S.db.entries);
    const q = String(p.q || '').trim().toLowerCase();
    const rows = accounts()
      .filter(e => (!q || searchKeys(e).includes(q)) && (!p.env || e.environment === p.env) && (!p.health || health.has(e.id)))
      .sort((a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0) || String(a.title).localeCompare(String(b.title), locale()));
    if (!rows.length)
      return quiet(accounts().length ? t('مفيش حساب بالشروط دي.', 'No account matches.') : t('لسه مفيش حسابات. ضيف أول حساب، أو قسّم ملف الحسابات القديم.', 'No accounts yet. Add one, or split your old accounts file.'));
    return `<div class="items">${rows.map(e => accountRow(e, health)).join('')}</div>`;
  }
};

// ---- Secure notes ----

function noteCard(e) {
  const folder = S.db.noteFolders.find(f => f.id === e.folderId);
  const moved = ['query', 'task'].includes(e.noteType);
  return `<article class="note-card ${S.params.focus === e.id ? 'highlight' : ''}" data-act="editNote" data-id="${esc(e.id)}" tabindex="0">
    <div class="row"><span class="tile ${moved ? 'c-masar' : 'c-indigo'}">${icon(noteIcon(e.noteType))}</span><div class="grow"><h3 data-user-content dir="auto">${esc(e.title || t('بدون عنوان', 'Untitled'))}</h3>
    <small class="muted">${esc(noteLabel(e.imported ? 'text' : e.noteType))}${folder ? ' · ' + esc(folder.title) : ''} · ${esc(fmtDate(e.updated))}</small></div>
    <button class="icon-btn ${e.favorite ? 'on' : ''}" data-act="star" data-id="${esc(e.id)}" aria-pressed="${!!e.favorite}">${icon('star')}</button></div>
    <p class="hidden-text">${t('المحتوى مخفي. افتح الملاحظة عشان تشوفه.', 'Hidden. Open the note to see it.')}</p></article>`;
}

Views.notes = {
  icon: 'note',
  color: 'c-indigo',
  title: () => t('الملاحظات الآمنة', 'Secure notes'),
  sub: () => t('أكواد الاسترداد ومفاتيح API والرخص', 'Recovery codes, API keys and licences'),
  count: () => secureNotes().length,
  actions: () => `<button class="btn small" data-act="newFolder">${icon('folder')}${t('فولدر جديد', 'New folder')}</button><button class="btn primary small" data-act="newNote">${icon('plus')}${t('ملاحظة جديدة', 'New note')}</button>`,
  toolbar: p => {
    const types = ['', ...M.NOTE_TYPES];
    const folder = S.db.noteFolders.find(f => f.id === p.folder);
    return `<div class="toolbar"><input class="field search" type="search" data-filter="q" value="${esc(p.q || '')}" placeholder="${t('دوّر في العناوين', 'Search titles')}">
      <select class="field" data-filter="folder"><option value="">${t('كل الفولدرات', 'All folders')}</option>${S.db.noteFolders.map(f => `<option value="${esc(f.id)}" ${p.folder === f.id ? 'selected' : ''}>${esc(f.title)}</option>`).join('')}</select>
      ${folder ? `<button class="btn small" data-act="renameFolder" data-id="${esc(folder.id)}">${icon('edit')}${t('غيّر الاسم', 'Rename')}</button><button class="btn small danger" data-act="deleteFolder" data-id="${esc(folder.id)}">${icon('trash')}</button>` : ''}
      <div class="chips">${types.map(type => `<button class="chip" data-filter-chip="type" data-value="${type}" aria-pressed="${(p.type || '') === type}">${type ? esc(noteLabel(type)) : t('الكل', 'All')}</button>`).join('')}</div></div>`;
  },
  list: p => {
    const q = String(p.q || '').trim().toLowerCase();
    const rows = secureNotes()
      .filter(e => (!q || String(e.title).toLowerCase().includes(q)) && (!p.folder || e.folderId === p.folder) && (!p.type || e.noteType === p.type))
      .sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
    const moved = secureNotes().filter(e => ['query', 'task'].includes(e.noteType)).length;
    const notice = moved
      ? `<div class="notice masar">${icon('masar')}<div class="grow"><b>${t(`فيه ${num(moved)} ملاحظة شغل مكانها مسار`, `${num(moved)} work notes belong in Masar`)}</b><p>${t('الـ queries والمهام بتتنقل لمسار من شاشة "النقل لمسار".', 'Queries and tasks move to Masar from the "Move to Masar" screen.')}</p></div><button class="btn small masar" data-open="masar">${t('افتح', 'Open')}</button></div>`
      : '';
    if (!rows.length) return notice + quiet(t('مفيش ملاحظات هنا.', 'No notes here.'));
    return `${notice}<div class="cards-grid">${rows.map(noteCard).join('')}</div>`;
  }
};

Views.favorites = {
  icon: 'star',
  color: 'c-gold',
  title: () => t('المفضلة', 'Favourites'),
  sub: () => t('اللي بتفتحه كل يوم', 'What you open every day'),
  count: () => S.db.entries.filter(e => e.favorite && ['credential', 'note'].includes(e.kind)).length,
  list: () => {
    const health = M.passwordHealth(S.db.entries);
    const favs = S.db.entries.filter(e => e.favorite);
    const acc = favs.filter(e => e.kind === 'credential'),
      notes = favs.filter(e => e.kind === 'note');
    if (!acc.length && !notes.length) return quiet(t('دوس على النجمة جنب أي حساب أو ملاحظة عشان يظهر هنا.', 'Press the star next to any account or note to pin it here.'));
    return `${acc.length ? `<h3 class="section-title">${t('حسابات', 'Accounts')}</h3><div class="items">${acc.map(e => accountRow(e, health)).join('')}</div>` : ''}${
      notes.length ? `<h3 class="section-title">${t('ملاحظات', 'Notes')}</h3><div class="cards-grid">${notes.map(noteCard).join('')}</div>` : ''
    }`;
  }
};

// ---- Row actions ----

const entryById = id => S.db.entries.find(e => e.id === id);

Act.star = ({ id }) =>
  commit(db => {
    const e = db.entries.find(x => x.id === id);
    e.favorite = !e.favorite;
  });

Act.copyUser = ({ id }) => copyText(entryById(id)?.username || '', t('اليوزر', 'the user'));

Act.copyPass = async ({ id }) => {
  const e = await fullEntry(id);
  if (e) copySecret(e.secret, id);
};

Act.accountMenu = ({ id }, button) => {
  const e = entryById(id);
  const m = masarSettings();
  openMenu(button, [
    { icon: 'edit', label: t('افتح وعدّل', 'Open and edit'), run: () => Act.editAccount({ id }) },
    { icon: 'link', label: t('انسخ مرجع قفل (للصقه في مسار)', 'Copy Qifl reference (for Masar)'), run: () => copyText(`qifl://item/${id}`, t('المرجع', 'the reference')) },
    e.imported && { icon: 'split', label: t('قسّمه لحسابات', 'Split into accounts'), run: () => Act.splitAccounts({ id }) },
    m.enabled && { icon: 'send', label: t('ابعت "غيّر الباسورد" لمسار', 'Send "change password" to Masar'), run: () => sendChangeTask(e) },
    '-',
    { icon: 'trash', label: t('امسح', 'Delete'), danger: true, run: () => deleteEntry(id) }
  ]);
};

/** SB.6: a task in Masar's Inbox. Only the account's name goes, never the user or password. */
async function sendChangeTask(e) {
  const m = masarSettings();
  const title = t(`غيّر باسورد ${e.title}`, `Change the password of ${e.title}`);
  if (M.secretReason(title)) return toast(vaultError('secret'));
  try {
    await desktopVault.masar.task(m.port, title);
    toast(t('اتبعتت لصندوق الوارد في مسار.', "Sent to Masar's Inbox."));
  } catch (error) {
    toast(vaultError(error.message));
  }
}

async function deleteEntry(id) {
  const e = entryById(id);
  if (!e) return;
  if (e.lockedProduction) {
    const values = await askPassword(t('امسح حساب Production', 'Delete a Production account'), {
      note: t('هيتمسح نهائيًا. أكّد كلمة سر الخزنة.', 'It is removed for good. Confirm the vault password.')
    });
    if (!values) return;
    try {
      const grant = await desktopVault.reauthenticate({ id, password: values.password });
      S.tokens[id] = grant.token;
    } catch (error) {
      return toast(vaultError(error.message));
    }
  } else if (!(await confirmBox(t(`تمسح "${e.title}" نهائيًا؟`, `Delete "${e.title}" for good?`), { ok: t('امسح', 'Delete'), danger: true }))) return;
  await commit(db => (db.entries = db.entries.filter(x => x.id !== id)));
  delete S.tokens[id];
}

// ---- The account editor ----

function placeOptions(list, chosen) {
  const names = list.map(x => x.name);
  if (chosen && !names.includes(chosen)) names.unshift(chosen);
  return `<option value="">${t('—', '—')}</option>${names.map(n => `<option ${n === chosen ? 'selected' : ''}>${esc(n)}</option>`).join('')}`;
}

async function openAccount(id, draft) {
  let e = draft || (id ? await fullEntry(id) : null);
  if (id && !e) return;
  e = e || { environment: 'Personal' };
  const m = masarSettings();
  const places = m.places || { projects: [], environments: [] };
  const existing = id ? entryById(id) : null;
  const body = `<div class="form-grid">
    <label class="f full">${t('الاسم', 'Name')}<input class="field" name="title" required maxlength="160" value="${esc(e.title || '')}" dir="auto" autofocus></label>
    <label class="f">${t('اليوزر أو الإيميل', 'User or email')}<span class="joined"><input class="field ltr" name="username" value="${esc(e.username || '')}" autocomplete="off"><button type="button" class="btn" data-copy-field="username" title="${t('انسخ', 'Copy')}">${icon('copy')}</button></span></label>
    <label class="f">${t('الباسورد', 'Password')}<span class="joined"><input class="field ltr" name="secret" type="password" value="${esc(e.secret || '')}" autocomplete="new-password"><button type="button" class="btn" data-show title="${t('اظهر', 'Show')}">${icon('eye')}</button><button type="button" class="btn" data-generate title="${t('ولّد باسورد', 'Generate')}">${icon('refresh')}</button><button type="button" class="btn" data-copy-secret title="${t('انسخ', 'Copy')}">${icon('copy')}</button></span><small class="strength" data-strength></small></label>
    <label class="f full">${t('اللينك', 'Link')}<input class="field ltr" name="url" type="url" value="${esc(e.url || '')}" placeholder="https://"></label>
    <label class="f">${t('البيئة', 'Environment')}<select class="field" name="environment">${ENVIRONMENTS.map(env => `<option value="${env}" ${e.environment === env ? 'selected' : ''}>${esc(envLabel(env))}</option>`).join('')}</select></label>
    <label class="f check"><input type="checkbox" name="favorite" ${e.favorite ? 'checked' : ''}> ${t('في المفضلة', 'Favourite')}</label>
    ${
      m.enabled
        ? `<label class="f">${t('المشروع في مسار', 'Project in Masar')}<select class="field" name="masarProject">${placeOptions(places.projects || [], e.masarProject)}</select></label>
    <label class="f">${t('البيئة في مسار', 'Environment in Masar')}<select class="field" name="masarEnv">${placeOptions(places.environments || [], e.masarEnv)}</select></label>`
        : ''
    }
    <label class="f full">${t('ملاحظات', 'Notes')}<textarea class="field" name="body" rows="4" dir="auto">${esc(e.body || '')}</textarea></label>
    ${id ? `<p class="muted full">${t('اتغيّر الباسورد', 'Password changed')} ${esc(ago(e.secretChangedAt || e.createdAt || e.updated))} · <a href="#" data-copy-ref>${t('انسخ مرجع قفل', 'Copy Qifl reference')}</a></p>` : ''}
  </div>`;
  const result = await modal({
    title: id ? e.title || t('حساب', 'Account') : t('حساب جديد', 'New account'),
    size: 'wide',
    guard: true,
    body,
    actions: [
      id && { label: t('امسح', 'Delete'), value: 'delete', kind: 'danger', start: true },
      { label: t('إلغاء', 'Cancel'), value: 'cancel' },
      { label: t('احفظ', 'Save'), kind: 'primary', submit: true }
    ].filter(Boolean),
    onOpen: dialog => {
      const form = dialog.querySelector('form');
      const secret = form.elements.secret;
      const meter = dialog.querySelector('[data-strength]');
      const showStrength = () => {
        const level = secret.value ? M.strength(secret.value) : '';
        meter.dataset.level = level;
        meter.textContent = level ? { weak: t('ضعيفة', 'Weak'), fair: t('مقبولة', 'Fair'), strong: t('قوية', 'Strong') }[level] : '';
      };
      secret.addEventListener('input', showStrength);
      showStrength();
      dialog.querySelector('[data-show]').onclick = ev => {
        secret.type = secret.type === 'password' ? 'text' : 'password';
        ev.currentTarget.innerHTML = icon(secret.type === 'password' ? 'eye' : 'eyeOff');
        if (secret.type === 'text' && id) desktopVault.reveal({ id, token: S.tokens[id] || null }).catch(() => {});
      };
      dialog.querySelector('[data-generate]').onclick = async () => {
        try {
          secret.value = await desktopVault.generatePassword(20);
          secret.type = 'text';
          showStrength();
        } catch (error) {
          toast(vaultError(error.message));
        }
      };
      dialog.querySelector('[data-copy-secret]').onclick = () => copySecret(secret.value, id);
      dialog.querySelector('[data-copy-field]').onclick = () => copyText(form.elements.username.value, t('اليوزر', 'the user'));
      const ref = dialog.querySelector('[data-copy-ref]');
      if (ref)
        ref.onclick = ev => {
          ev.preventDefault();
          copyText(`qifl://item/${id}`, t('المرجع', 'the reference'));
        };
      S.draft = () => (S.tokens[id] ? null : { ...existing, ...formValues(form), id: id || undefined, kind: 'credential' });
    },
    submit: async values => {
      const now = new Date().toISOString();
      const entry = {
        ...(existing || {}),
        ...e,
        id: id || crypto.randomUUID(),
        kind: 'credential',
        title: values.title.trim(),
        username: values.username.trim(),
        secret: values.secret,
        url: values.url.trim(),
        environment: values.environment,
        favorite: values.favorite,
        body: values.body,
        masarProject: values.masarProject ?? e.masarProject ?? '',
        masarEnv: values.masarEnv ?? e.masarEnv ?? '',
        imported: false,
        updated: now
      };
      entry.createdAt ||= now;
      if (!id || values.secret !== (e.secret || '')) entry.secretChangedAt = now;
      if (S.tokens[entry.id]) delete entry.lockedProduction;
      const ok = await commit(db => {
        db.entries = db.entries.filter(x => x.id !== entry.id);
        db.entries.push(entry);
      });
      if (!ok) return false;
      toast(t('اتحفظ.', 'Saved.'));
    }
  });
  S.draft = null;
  if (result === 'delete') deleteEntry(id);
}

const formValues = form => Object.fromEntries([...form.elements].filter(x => x.name).map(x => [x.name, x.type === 'checkbox' ? x.checked : x.value]));

Act.editAccount = ({ id }) => openAccount(id);
Act.newAccount = () => openAccount(null);

// ---- The note editor ----

async function openNote(id, draft, { paste = false } = {}) {
  const e = draft || (id ? entryById(id) : null) || { noteType: 'text' };
  const moved = ['query', 'task'].includes(e.noteType);
  const types = [...M.NOTE_TYPES, ...(M.NOTE_TYPES.includes(e.noteType) ? [] : [e.noteType])];
  if (id) desktopVault.reveal({ id, token: null }).catch(() => {});
  const result = await modal({
    title: id ? e.title || t('ملاحظة', 'Note') : t('ملاحظة آمنة جديدة', 'New secure note'),
    size: 'wide',
    guard: true,
    body: `<div class="form-grid">
      ${moved ? `<div class="notice masar full">${icon('masar')}<div class="grow">${t('النوع ده مكانه مسار. هيتنقل لما تعمل "النقل لمسار".', 'This kind belongs in Masar. It moves with "Move to Masar".')}</div></div>` : ''}
      <label class="f full">${t('العنوان', 'Title')}<input class="field" name="title" required maxlength="160" value="${esc(e.title || '')}" dir="auto" autofocus></label>
      <label class="f">${t('النوع', 'Kind')}<select class="field" name="noteType">${types.map(type => `<option value="${type}" ${e.noteType === type ? 'selected' : ''}>${esc(noteLabel(type))}</option>`).join('')}</select></label>
      <label class="f">${t('الفولدر', 'Folder')}<select class="field" name="folderId"><option value="">—</option>${S.db.noteFolders.map(f => `<option value="${esc(f.id)}" ${e.folderId === f.id ? 'selected' : ''}>${esc(f.title)}</option>`).join('')}</select></label>
      <label class="f full"><span class="row"><span class="grow">${t('المحتوى', 'Content')}</span><button type="button" class="btn small ghost" data-paste>${icon('paste')}${t('الصق من الحافظة', 'Paste from clipboard')}</button><button type="button" class="btn small ghost" data-copy-body>${icon('copy')}${t('انسخ', 'Copy')}</button></span><textarea class="field ${e.noteType === 'query' ? 'mono ltr' : ''}" name="body" rows="12" dir="auto" data-user-content>${esc(e.body || '')}</textarea></label>
      <label class="f check"><input type="checkbox" name="favorite" ${e.favorite ? 'checked' : ''}> ${t('في المفضلة', 'Favourite')}</label>
    </div>`,
    actions: [
      id && { label: t('امسح', 'Delete'), value: 'delete', kind: 'danger', start: true },
      { label: t('إلغاء', 'Cancel'), value: 'cancel' },
      { label: t('احفظ', 'Save'), kind: 'primary', submit: true }
    ].filter(Boolean),
    onOpen: dialog => {
      const form = dialog.querySelector('form');
      const pasteIn = async () => {
        try {
          const text = await desktopVault.pasteText();
          if (!text) return toast(t('الحافظة فاضية.', 'The clipboard is empty.'));
          form.elements.body.value = form.elements.body.value ? form.elements.body.value + '\n' + text : text;
          if (!form.elements.title.value) form.elements.title.value = text.split('\n')[0].slice(0, 60);
        } catch (error) {
          toast(vaultError(error.message));
        }
      };
      dialog.querySelector('[data-paste]').onclick = pasteIn;
      dialog.querySelector('[data-copy-body]').onclick = () => copySecret(form.elements.body.value, id);
      S.draft = () => ({ ...(id ? entryById(id) : {}), ...formValues(form), id: id || undefined, kind: 'note' });
      if (paste) pasteIn();
    },
    submit: async values => {
      const now = new Date().toISOString();
      const entry = {
        ...(id ? entryById(id) : {}),
        id: id || crypto.randomUUID(),
        kind: 'note',
        title: values.title.trim(),
        noteType: values.noteType,
        folderId: values.folderId,
        body: values.body,
        favorite: values.favorite,
        url: '',
        username: '',
        secret: '',
        environment: e.environment || '',
        imported: e.imported && values.body === e.body,
        updated: now
      };
      entry.createdAt ||= now;
      const ok = await commit(db => {
        db.entries = db.entries.filter(x => x.id !== entry.id);
        db.entries.push(entry);
      });
      if (!ok) return false;
      toast(t('اتحفظت.', 'Saved.'));
    }
  });
  S.draft = null;
  if (result === 'delete') deleteEntry(id);
}

Act.editNote = ({ id }, el, event) => {
  if (event?.target.closest('[data-act="star"]')) return;
  openNote(id);
};
Act.newNote = () => openNote(null);

async function askName(title, value = '') {
  const v = await modal({
    title,
    size: 'narrow',
    body: `<label class="f">${t('الاسم', 'Name')}<input class="field" name="name" required maxlength="80" value="${esc(value)}" autofocus></label>`,
    actions: [
      { label: t('إلغاء', 'Cancel'), value: 'cancel' },
      { label: t('احفظ', 'Save'), kind: 'primary', submit: true }
    ]
  });
  return v?.name?.trim() || null;
}

Act.newFolder = async () => {
  const name = await askName(t('فولدر جديد', 'New folder'));
  if (name) commit(db => db.noteFolders.push({ id: crypto.randomUUID(), title: name }));
};
Act.renameFolder = async ({ id }) => {
  const f = S.db.noteFolders.find(x => x.id === id);
  const name = await askName(t('اسم الفولدر', 'Folder name'), f?.title);
  if (name) commit(db => (db.noteFolders.find(x => x.id === id).title = name));
};
Act.deleteFolder = async ({ id }) => {
  if (!(await confirmBox(t('تمسح الفولدر؟ الملاحظات اللي فيه هتفضل من غير فولدر.', 'Delete the folder? Its notes stay, without a folder.'), { danger: true, ok: t('امسح', 'Delete') }))) return;
  S.params.folder = '';
  commit(db => {
    db.noteFolders = db.noteFolders.filter(f => f.id !== id);
    for (const e of db.entries) if (e.folderId === id) e.folderId = '';
  });
};

// ---- SM.5: split a whole accounts file into one account each ----

Act.splitAccounts = async ({ id } = {}) => {
  const source = id ? entryById(id) : null;
  let text = source?.body || '';
  if (!text) {
    const v = await modal({
      title: t('قسّم ملف حسابات', 'Split an accounts file'),
      size: 'wide',
      body: `<p class="muted">${t('الصق الملف كله. هقترح حساب لكل جزء فيه يوزر أو باسورد، وانت تختار.', 'Paste the whole file. Each part with a user or password becomes a suggested account; you choose.')}</p><textarea class="field ltr" name="text" rows="14" required data-user-content></textarea>`,
      actions: [
        { label: t('إلغاء', 'Cancel'), value: 'cancel' },
        { label: t('اقترح', 'Suggest'), kind: 'primary', submit: true }
      ]
    });
    if (!v) return;
    text = v.text;
  }
  const found = M.splitAccounts(text);
  if (!found.length) return toast(t('مالقيتش حسابات واضحة في النص ده.', 'No clear accounts were found in that text.'));
  const v = await modal({
    title: t(`لقيت ${num(found.length)} حساب`, `Found ${num(found.length)} accounts`),
    size: 'wide',
    body: `<p class="muted">${t('شيل علامة اللي مش عايزه وعدّل الأسماء. الباسورد مش ظاهر هنا.', 'Untick what you do not want and fix the names. Passwords are not shown here.')}</p>${found
      .map(
        (a, i) =>
          `<div class="split-row"><input type="checkbox" name="pick${i}" checked aria-label="${t('ضيفه', 'Add')}"><input class="field" name="title${i}" value="${esc(a.title)}" dir="auto"><span class="ltr muted">${esc(a.username || '—')}</span><span>${a.secret ? '••••••' : t('من غير باسورد', 'no password')}</span>${envBadge(a.environment)}</div>`
      )
      .join('')}${source ? `<label class="f check"><input type="checkbox" name="removeSource"> ${t('امسح الملف الأصلي بعد التقسيم', 'Delete the original file afterwards')}</label>` : ''}`,
    actions: [
      { label: t('إلغاء', 'Cancel'), value: 'cancel' },
      { label: t('ضيف المختارين', 'Add the ticked ones'), kind: 'primary', submit: true }
    ]
  });
  if (!v) return;
  const now = new Date().toISOString();
  const added = found
    .map((a, i) => ({ a, i }))
    .filter(({ i }) => v[`pick${i}`])
    .map(({ a, i }) => ({
      id: crypto.randomUUID(),
      kind: 'credential',
      title: (v[`title${i}`] || a.title).trim() || a.username || t('حساب', 'Account'),
      username: a.username,
      secret: a.secret,
      url: a.url,
      environment: a.environment,
      body: a.body,
      favorite: false,
      imported: false,
      createdAt: now,
      secretChangedAt: now,
      updated: now
    }));
  if (!added.length) return;
  const ok = await commit(db => {
    db.entries.push(...added);
    if (source && v.removeSource) db.entries = db.entries.filter(x => x.id !== source.id);
  });
  if (ok) toast(t(`اتضاف ${num(added.length)} حساب.`, `Added ${num(added.length)} accounts.`));
};
