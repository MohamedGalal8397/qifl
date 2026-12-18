'use strict';
// The security log, the settings and moving the work parts to Masar.

const AUDIT = {
  UNLOCK: ['فتح الخزنة', 'Vault opened', 'ok'],
  REVEAL: ['عرض سر', 'A secret was shown', ''],
  COPY_SECRET: ['نسخ باسورد', 'A password was copied', ''],
  BACKUP_EXPORTED: ['نسخة احتياطية', 'Backup made', 'ok'],
  MASAR_EXPORTED: ['ملف النقل لمسار', 'Masar file made', ''],
  MOVED_TO_MASAR: ['شيل اللي اتنقل لمسار', 'Moved parts removed', 'warn'],
  PASSWORD_CHANGED: ['تغيير كلمة السر', 'Password changed', 'warn'],
  PASSWORD_RESET: ['استرجاع برمز الاسترداد', 'Recovered with the code', 'bad'],
  RECOVERY_CODE_CREATED: ['رمز استرداد جديد', 'New recovery code', 'ok'],
  DURESS_CONFIGURED: ['كلمة سر الطوارئ اتظبطت', 'Duress password set', 'warn'],
  DURESS_DISABLED: ['كلمة سر الطوارئ اتقفلت', 'Duress password off', 'warn'],
  RESTORED: ['استرجاع نسخة احتياطية', 'Backup restored', 'bad']
};

const securityRows = () => (S.db.audit || []).filter(r => r.entityType === 'security').sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));

function auditLine(r) {
  const [ar, en, level] = AUDIT[r.action] || [r.action, r.action, ''];
  const item = r.entityId && r.entityId !== 'vault' ? S.db.entries.find(e => e.id === r.entityId) : null;
  const failed = r.metadata?.failedBefore;
  const extra = [
    item ? esc(item.title) : r.entityId && r.entityId !== 'vault' ? t('عنصر اتمسح', 'a deleted item') : '',
    failed ? `<span class="badge bad">${t(`قبلها ${num(failed)} محاولة غلط`, `${num(failed)} wrong tries before`)}</span>` : ''
  ]
    .filter(Boolean)
    .join(' ');
  return `<div class="audit-row"><span class="dot ${failed ? 'bad' : level}"></span><div class="grow"><b>${esc(t(ar, en))}</b>${extra ? ` <small class="muted">· ${extra}</small>` : ''}</div><time>${esc(fmtTime(r.timestamp))}</time></div>`;
}

function auditDays(rows) {
  const days = new Map();
  for (const r of rows) {
    const key = M.localDate(new Date(r.timestamp));
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(r);
  }
  return [...days].map(([day, list]) => `<div class="audit-day"><h3 class="section-title">${esc(fmtDate(day))}</h3>${list.map(auditLine).join('')}</div>`).join('');
}

Views.security = {
  icon: 'shield',
  color: 'c-slate',
  title: () => t('سجل الأمان', 'Security log'),
  sub: () => t('مين فتح الخزنة وإمتى ونسخ إيه', 'When the vault was opened, and what was shown or copied'),
  toolbar: p =>
    `<div class="toolbar"><div class="chips">${[
      ['', t('الكل', 'All')],
      ['UNLOCK', t('الفتح', 'Opening')],
      ['secrets', t('الأسرار', 'Secrets')],
      ['changes', t('تغييرات مهمة', 'Big changes')]
    ]
      .map(([v, l]) => `<button class="chip" data-filter-chip="kind" data-value="${v}" aria-pressed="${(p.kind || '') === v}">${l}</button>`)
      .join('')}</div></div>`,
  list: p => {
    const groups = { UNLOCK: ['UNLOCK'], secrets: ['REVEAL', 'COPY_SECRET'] };
    const rows = securityRows().filter(r => !p.kind || (groups[p.kind] ? groups[p.kind].includes(r.action) : !['UNLOCK', 'REVEAL', 'COPY_SECRET'].includes(r.action)));
    const failed = securityRows().find(r => r.action === 'UNLOCK' && r.metadata?.failedBefore);
    const warn = failed
      ? `<div class="notice warn">${icon('alert')}<div class="grow"><b>${t('حد كتب كلمة سر غلط قبل آخر فتح', 'Someone typed a wrong password before an opening')}</b><p>${esc(fmtDate(failed.timestamp, true))}</p></div></div>`
      : '';
    return warn + (rows.length ? auditDays(rows.slice(0, 400)) : quiet(t('لسه مفيش حاجة في السجل.', 'Nothing in the log yet.')));
  }
};

// ---- Settings ----

const sw = (name, on, label) => `<button type="button" class="switch" role="switch" data-act="toggle" data-key="${name}" aria-checked="${!!on}" aria-label="${esc(label)}"></button>`;

function setting(title, hint, control) {
  return `<div class="setting"><div class="grow"><b>${esc(title)}</b>${hint ? `<small>${esc(hint)}</small>` : ''}</div>${control}</div>`;
}

Views.settings = {
  icon: 'gear',
  color: 'c-slate',
  title: () => t('الإعدادات', 'Settings'),
  sub: () => t('الأمان والبيانات والشكل والربط مع مسار', 'Security, data, look and the Masar link'),
  list: () => {
    const s = settings(),
      m = masarSettings(),
      info = S.db.vaultInfo || {};
    const auto = s.autoLockMinutes ?? 5;
    const theme = localStorage.getItem('qifl.theme') || 'system',
      size = localStorage.getItem('qifl.size') || 'normal';
    const option = (value, label, chosen) => `<option value="${value}" ${String(chosen) === String(value) ? 'selected' : ''}>${esc(label)}</option>`;
    return `
    <section class="settings-sec panel"><h2>${t('الأمان', 'Security')}</h2>
      ${setting(t('كلمة السر', 'Password'), t('البيانات كلها بتفضل زي ما هي. النسخ القديمة بتفضل بكلمة سرها القديمة.', 'All data stays as it is. Old backups keep their old password.'), `<button class="btn small" data-act="changePassword">${t('غيّرها', 'Change')}</button>`)}
      ${setting(t('رمز الاسترداد', 'Recovery code'), t('الطريقة الوحيدة لو نسيت كلمة السر. الجديد بيلغي القديم.', 'The only way back if you forget the password. A new one replaces the old.'), `<button class="btn small" data-act="newRecovery">${t('اعمل رمز جديد', 'New code')}</button>`)}
      ${setting(t('اقفل لوحدها بعد', 'Lock by itself after'), t('وكمان لما تقفل الويندوز أو الجهاز ينام.', 'Also when Windows locks or the PC sleeps.'), `<select class="field" data-setting="autoLockMinutes">${[1, 5, 15, 30, 0].map(n => option(n, n ? t(`${n} دقيقة`, `${n} min`) : t('أبدًا', 'Never'), auto)).join('')}</select>`)}
      ${setting(t('امنع تصوير الشاشة', 'Block screen capture'), t('الشاشة بتطلع سودا في السكرين شوت وبرامج مشاركة الشاشة.', 'The window shows black in screenshots and screen sharing.'), sw('captureProtection', s.captureProtection !== false, t('امنع تصوير الشاشة', 'Block screen capture')))}
      ${setting(t('خصوصية الصفحة', 'Page privacy'), t('Alt+Shift+P بيبدّل بينهم في أي وقت.', 'Alt+Shift+P switches at any time.'), `<select class="field" data-setting="defaultPrivacyMode">${[
        ['OFF', t('مقفولة', 'Off')],
        ['SELECTIVE_BLUR', t('اطمس البيانات', 'Blur the data')],
        ['REVERSE_REVEAL', t('اطمس كله ما عدا اللي تحت الماوس', 'Blur all but under the mouse')]
      ]
        .map(([v, l]) => option(v, l, s.defaultPrivacyMode))
        .join('')}</select>`)}
      ${setting(t('كلمة سر الطوارئ', 'Duress password'), t('بتفتح خزنة فاضية منفصلة لو حد أجبرك تفتح.', 'Opens a separate empty vault if someone forces you to open it.'), `<button class="btn small" data-act="duress">${t('ظبّطها', 'Set up')}</button>`)}
    </section>
    <section class="settings-sec panel"><h2>${t('البيانات', 'Data')}</h2>
      ${setting(t('نسخة احتياطية مشفّرة', 'Encrypted backup'), t('آخر نسخة: ', 'Last backup: ') + ago(info.lastBackupAt), `<button class="btn small primary" data-act="backup">${t('اعمل نسخة', 'Back up')}</button>`)}
      ${setting(t('استرجع نسخة', 'Restore a backup'), t('الخزنة الحالية بيتعملها نسخة الأول في فولدر البيانات.', 'The current vault is copied to the data folder first.'), `<label class="btn small">${t('اختار ملف', 'Choose a file')}<input type="file" accept=".daftar,.json" data-restore hidden></label>`)}
      ${setting(t('استورد ملفات نصية', 'Import text files'), t('ملفات notepad القديمة بتدخل كملاحظات مخفية، وملف الحسابات تقسّمه بعدها.', 'Old notepad files come in as hidden notes; split an accounts file afterwards.'), `<label class="btn small">${t('اختار ملفات', 'Choose files')}<input type="file" accept=".txt,.md,.sql" multiple data-import hidden></label>`)}
      ${setting(t('فولدر البيانات', 'Data folder'), '', `<button class="btn small" data-act="openFolder">${icon('folder')}${t('افتح', 'Open')}</button>`)}
    </section>
    <section class="settings-sec panel"><h2>${t('الشكل', 'Look')}</h2>
      ${setting(t('اللغة', 'Language'), '', `<select class="field" data-pref="lang">${option('ar', 'العربية', S.lang)}${option('en', 'English', S.lang)}</select>`)}
      ${setting(t('الألوان', 'Colours'), '', `<select class="field" data-pref="theme">${option('system', t('زي الويندوز', 'Like Windows'), theme)}${option('light', t('فاتح', 'Light'), theme)}${option('dark', t('غامق', 'Dark'), theme)}</select>`)}
      ${setting(t('حجم الخط', 'Text size'), '', `<select class="field" data-pref="size">${option('small', t('صغير', 'Small'), size)}${option('normal', t('عادي', 'Normal'), size)}${option('large', t('كبير', 'Large'), size)}</select>`)}
    </section>
    <section class="settings-sec panel"><h2>${t('الربط مع مسار', 'Masar link')}</h2>
      ${setting(t('اربط مع مسار', 'Link with Masar'), t('اختياري. مسار بيشتغل على نفس الجهاز. ولا سر بيطلع لمسار أبدًا.', 'Optional. Masar runs on this PC. No secret ever goes to Masar.'), sw('masar.enabled', m.enabled, t('اربط مع مسار', 'Link with Masar')))}
      ${
        m.enabled
          ? `${setting(t('البورت', 'Port'), S.masarOnline === null ? '' : S.masarOnline ? t('مسار شغال', 'Masar is running') : t('مسار مش شغال دلوقتي', 'Masar is not running now'), `<span class="row"><input class="field ltr" type="number" min="1024" max="65535" value="${m.port}" data-setting="masar.port"><button class="btn small" data-act="checkMasar">${icon('refresh')}${t('اختبر', 'Test')}</button></span>`)}
      ${setting(t('المشاريع والبيئات', 'Projects and environments'), t(`عندك ${num((m.places?.projects || []).length)} مشروع من مسار. بتظهر في محرر الحساب.`, `${num((m.places?.projects || []).length)} projects from Masar, shown in the account editor.`), `<button class="btn small" data-act="refreshPlaces">${icon('refresh')}${t('حدّث', 'Refresh')}</button>`)}
      ${setting(t('لينكات qifl://', 'qifl:// links'), t('عشان زرار 🔑 في مسار يفتح الحساب هنا. بيتسجل للويندوز يوزر بتاعك بس.', "So Masar's 🔑 button opens the account here. Registered for your Windows user only."), sw('masar.protocol', m.protocol, 'qifl://'))}`
          : ''
      }
    </section>
    <section class="settings-sec panel"><h2>${t('عن قفل', 'About Qifl')}</h2>
      <p class="card-b muted">${t('قفل (اسمه القديم دفتر) خزنة محلية: الحسابات والملاحظات الآمنة والفلوس. متشفّرة بـ AES-256-GCM ومفتاحها من Argon2id، ومفيش أي حاجة بتطلع من الجهاز.', 'Qifl (formerly Daftar) is a local vault: accounts, secure notes and money. Encrypted with AES-256-GCM under an Argon2id key; nothing leaves this PC.')}</p></section>`;
  }
};

// Settings controls

function setPath(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  for (const k of keys.slice(0, -1)) o = o[k] ||= {};
  o[keys.at(-1)] = value;
}
const getPath = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);

Act.toggle = async ({ key }) => {
  const s = settings();
  masarSettings();
  const now = key === 'captureProtection' ? s.captureProtection === false : !getPath(s, key);
  if (key === 'masar.protocol') {
    try {
      await desktopVault.setProtocol(now);
    } catch (error) {
      return toast(vaultError(error.message));
    }
  }
  if (key === 'captureProtection') desktopVault.setCaptureProtection(now).catch(() => {});
  await commit(() => setPath(s, key, now));
  if (key === 'masar.enabled' && now) Act.checkMasar();
};

function changeSetting(key, value) {
  const s = settings();
  masarSettings();
  if (key === 'autoLockMinutes') value = Number(value);
  if (key === 'masar.port') {
    value = Number(value);
    if (!(value >= 1024 && value <= 65535)) return toast(t('البورت لازم يكون بين 1024 و 65535.', 'The port must be between 1024 and 65535.'));
  }
  if (key === 'defaultPrivacyMode') window.applyPrivacyDefault?.(value);
  commit(() => setPath(s, key, value));
}

function changePref(key, value) {
  try {
    localStorage.setItem('qifl.' + key, value);
  } catch {}
  if (key === 'lang') setLang(value);
  if (key === 'theme') applyTheme(value);
  if (key === 'size') document.documentElement.dataset.size = value;
  App.render();
}

Act.checkMasar = async () => {
  S.masarOnline = await desktopVault.masar.status(masarSettings().port).catch(() => false);
  App.refresh();
  toast(S.masarOnline ? t('مسار شغال ومتوصل.', 'Masar is running and reachable.') : vaultError('masar_off'));
};

Act.refreshPlaces = async () => {
  const m = masarSettings();
  try {
    const places = await desktopVault.masar.places(m.port);
    await commit(() => (masarSettings().places = { projects: places.projects || [], environments: places.environments || [], at: new Date().toISOString() }));
    toast(t(`جبت ${num(places.projects?.length || 0)} مشروع من مسار.`, `Got ${num(places.projects?.length || 0)} projects from Masar.`));
  } catch (error) {
    toast(vaultError(error.message));
  }
};

Act.openFolder = () => desktopVault.openFolder().catch(error => toast(vaultError(error.message)));

/** Rereads the vault so fields only the vault writes (vaultInfo, the log) show up. */
async function reread() {
  await settle();
  S.db = await desktopVault.read();
  App.refresh();
}

Act.backup = async () => {
  const v = await askPassword(t('نسخة احتياطية مشفّرة', 'Encrypted backup'), { note: t('النسخة بتتشفّر بكلمة سر الخزنة.', 'The backup is encrypted with the vault password.') });
  if (!v) return;
  try {
    await settle();
    const saved = await desktopVault.exportBackup(v.password, null, `qifl-backup-${M.localDate()}.daftar`);
    if (saved) toast(t('النسخة اتحفظت.', 'Backup saved.'));
    await reread();
  } catch (error) {
    toast(vaultError(error.message));
  }
};

async function restoreFile(file, { fromGate = false } = {}) {
  try {
    const text = await file.text();
    try {
      JSON.parse(text);
    } catch {
      throw Error('corrupt');
    }
    const v = await askPassword(t('استرجع نسخة احتياطية', 'Restore a backup'), { label: t('كلمة سر النسخة', 'The backup password'), current: !fromGate });
    if (!v) return;
    if (!fromGate && !(await confirmBox(t('تبدّل الخزنة الحالية بالنسخة دي؟ هتتعمل نسخة من الحالية في فولدر البيانات.', 'Replace the current vault with this backup? A copy of the current one is kept in the data folder.'), { danger: true, ok: t('بدّل', 'Replace') })))
      return;
    if (!fromGate) await settle();
    await desktopVault.restore(text, v.password, v.current || null);
    location.reload();
  } catch (error) {
    toast(vaultError(error.message));
  }
}

async function importFiles(files) {
  try {
    const entries = [];
    for (const file of files) {
      if (file.size > 2000000) throw Error('too_large');
      const accountsFile = /^(accounts|credentials|keys|passwords?)\.txt$/i.test(file.name);
      const now = new Date().toISOString();
      entries.push({ id: crypto.randomUUID(), kind: accountsFile ? 'credential' : 'note', noteType: 'text', imported: true, title: file.name, body: await file.text(), environment: 'Personal', url: '', username: '', secret: '', favorite: false, createdAt: now, updated: now });
    }
    if (await commit(db => db.entries.push(...entries))) toast(t(`اتستورد ${num(files.length)} ملف.`, `Imported ${num(files.length)} files.`));
  } catch (error) {
    toast(vaultError(error.message === 'too_large' ? 'too_large' : error.message));
  }
}

Act.changePassword = () =>
  modal({
    title: t('غيّر كلمة السر', 'Change the password'),
    size: 'narrow',
    body: `<label class="f">${t('الحالية', 'Current')}<input class="field ltr" name="current" type="password" required autofocus></label><label class="f">${t('الجديدة', 'New')}<input class="field ltr" name="next" type="password" required minlength="8"></label><label class="f">${t('الجديدة تاني', 'New again')}<input class="field ltr" name="confirm" type="password" required minlength="8"></label>`,
    actions: [
      { label: t('إلغاء', 'Cancel'), value: 'cancel' },
      { label: t('غيّر', 'Change'), kind: 'primary', submit: true }
    ],
    submit: async v => {
      if (v.next !== v.confirm) {
        toast(t('الكلمتين مش زي بعض.', 'The passwords do not match.'));
        return false;
      }
      await settle();
      await desktopVault.changePassword(v.current, v.next, null);
      toast(t('كلمة السر اتغيرت.', 'Password changed.'));
      await reread();
    }
  });

function showRecoveryCode(code) {
  return modal({
    title: t('احفظ رمز الاسترداد', 'Save your recovery code'),
    body: `<p>${t('ده الطريق الوحيد لو نسيت كلمة السر. بيظهر مرة واحدة بس. احفظه برة البرنامج ده.', 'The only way back if you forget the password. Shown once. Keep it outside this app.')}</p><div class="code-box ltr mono" data-user-content>${esc(code)}</div><p><button type="button" class="btn small" data-copy>${icon('copy')}${t('انسخ', 'Copy')}</button></p><label class="f check"><input type="checkbox" name="saved" required> ${t('حفظته في مكان آمن', 'I saved it somewhere safe')}</label>`,
    actions: [{ label: t('كمّل', 'Continue'), kind: 'primary', submit: true }],
    onOpen: dialog => (dialog.querySelector('[data-copy]').onclick = () => copySecret(code))
  });
}

Act.newRecovery = async () => {
  const v = await askPassword(t('رمز استرداد جديد', 'New recovery code'), { note: t('الرمز الجديد بيلغي أي رمز قبله.', 'A new code replaces any earlier one.') });
  if (!v) return;
  try {
    await showRecoveryCode(await desktopVault.newRecoveryCode(v.password));
    await reread();
  } catch (error) {
    toast(vaultError(error.message));
  }
};

Act.duress = () =>
  modal({
    title: t('كلمة سر الطوارئ', 'Duress password'),
    size: 'narrow',
    body: `<p class="muted">${t('بتفتح خزنة فاضية منفصلة. لو ظبطت واحدة جديدة، الخزنة الفاضية القديمة بتتمسح.', 'It opens a separate empty vault. Setting a new one clears the old empty vault.')}</p><label class="f">${t('كلمة سر الخزنة', 'Vault password')}<input class="field ltr" name="password" type="password" required autofocus></label><label class="f">${t('كلمة سر الطوارئ الجديدة', 'New duress password')}<input class="field ltr" name="duress" type="password" minlength="8"></label><label class="f check"><input type="checkbox" name="disable"> ${t('اقفل كلمة سر الطوارئ', 'Turn the duress password off')}</label>`,
    actions: [
      { label: t('إلغاء', 'Cancel'), value: 'cancel' },
      { label: t('احفظ', 'Save'), kind: 'primary', submit: true }
    ],
    submit: async v => {
      if (v.disable) await desktopVault.disableDuress(v.password);
      else if (!v.duress) {
        toast(t('اكتب كلمة سر الطوارئ.', 'Type a duress password.'));
        return false;
      } else await desktopVault.setDuress(v.password, v.duress);
      toast(t('اتحفظ.', 'Saved.'));
      await reread();
    }
  });

// ---- Move the work parts to Masar (SM.3, D3) ----

Views.masar = {
  icon: 'masar',
  color: 'c-masar',
  title: () => t('النقل لمسار', 'Move to Masar'),
  sub: () => t('الروابط والاجتماعات والمهام والـ queries والـ deploys مكانها مسار', 'Links, meetings, tasks, queries and deploys belong in Masar'),
  hidden: () => !M.hasMoved(S.db),
  count: () => Object.values(M.movedParts(S.db)).reduce((a, b) => a + b, 0),
  list: () => {
    const parts = M.movedParts(S.db),
      info = S.db.vaultInfo || {};
    const names = {
      links: t('روابط', 'links'),
      meetings: t('اجتماعات', 'meetings'),
      tasks: t('مهام', 'tasks'),
      queries: t('queries', 'queries'),
      deployments: t('deploys', 'deploys'),
      scratchpads: t('مسودات', 'scratchpads')
    };
    const counts = Object.entries(parts)
      .filter(([, n]) => n)
      .map(([k, n]) => `<span class="badge masar">${num(n)} ${esc(names[k])}</span>`)
      .join(' ');
    const exported = !!info.masarExportAt;
    if (!M.hasMoved(S.db)) return `<div class="notice">${icon('check')}<div class="grow"><b>${t('خلاص، مفيش حاجة تتنقل.', 'Done: nothing left to move.')}</b></div></div>`;
    return `<p class="muted">${t('قفل بقى خزنة بس: الحسابات والملاحظات الآمنة والفلوس. الباقي مكانه مسار. الحسابات والأسرار عمرها ما بتطلع.', 'Qifl is a vault now: accounts, secure notes and money. The rest belongs in Masar. Accounts and secrets never leave.')}</p>
      <p>${counts}</p>
      <div class="steps">
        <div class="step ${exported ? 'done' : ''}"><h3>${t('اعمل ملف النقل', 'Make the Masar file')}</h3><p>${t('ملف JSON فيه الشغل بس. أي حاجة شكلها باسورد أو كارت أو مفتاح بتتساب هنا.', 'A JSON file with the work parts only. Anything that looks like a password, card or key stays here.')}${exported ? ' · ' + t('آخر ملف: ', 'Last file: ') + esc(fmtDate(info.masarExportAt, true)) : ''}</p><button class="btn primary small" data-act="exportMasar">${icon('file')}${t('اعمل الملف', 'Make the file')}</button></div>
        <div class="step"><h3>${t('استورده في مسار', 'Import it in Masar')}</h3><p>${t('في مسار: الشغل ← استيراد ← اختار "قفل/دفتر" وارفع الملف. راجع المعاينة واستورد.', 'In Masar: Work → Import → choose "Qifl/Daftar" and upload the file. Check the preview, then import.')}</p></div>
        <div class="step"><h3>${t('شيلهم من هنا', 'Remove them here')}</h3><p>${t('بعد ما تتأكد إنهم وصلوا مسار. بتتعمل نسخة من الخزنة الأول.', 'After you check they arrived in Masar. A copy of the vault is made first.')}</p><button class="btn small danger" data-act="removeMoved" ${exported ? '' : 'disabled'}>${icon('trash')}${t('شيلهم', 'Remove them')}</button></div>
      </div>`;
  }
};

Act.exportMasar = async () => {
  const v = await askPassword(t('ملف النقل لمسار', 'Masar file'));
  if (!v) return;
  try {
    await settle();
    const report = await desktopVault.exportMasar(v.password, `qifl-to-masar-${M.localDate()}.json`);
    if (!report) return;
    const moved = report.links + report.meetings + report.notes + report.tasks + report.queries + report.deployments + report.scratchpads;
    await modal({
      title: t('الملف اتعمل', 'File made'),
      size: 'narrow',
      body: `<p>${t(`فيه ${num(moved)} حاجة لمسار.`, `${num(moved)} items for Masar.`)}</p>${report.leftOutSecrets ? `<div class="notice warn">${icon('alert')}<div class="grow">${t(`${num(report.leftOutSecrets)} حاجة شكلها فيها سر، فاتسابت هنا. انقلها بإيدك من غير السر.`, `${num(report.leftOutSecrets)} items look like they hold a secret, so they stayed here. Move them by hand without the secret.`)}</div></div>` : ''}<p class="muted">${t(`${num(report.keptHere)} حساب وملاحظة آمنة فضلوا هنا.`, `${num(report.keptHere)} accounts and secure notes stay here.`)}</p>`,
      actions: [{ label: t('تمام', 'OK'), kind: 'primary', submit: true }]
    });
    await reread();
  } catch (error) {
    toast(vaultError(error.message));
  }
};

Act.removeMoved = async () => {
  if (!(await confirmBox(t('اتأكدت إن الحاجات وصلت مسار؟ هتتشال من هنا (وبتتعمل نسخة الأول).', 'Did you check everything arrived in Masar? They are removed here (a copy is made first).'), { danger: true, ok: t('شيلهم', 'Remove') }))) return;
  const v = await askPassword(t('شيل اللي اتنقل', 'Remove the moved parts'));
  if (!v) return;
  try {
    await settle();
    const removed = await desktopVault.removeMoved(v.password);
    await reread();
    toast(t(`اتشال ${num(removed.entries + removed.deployments + removed.scratchpads)} حاجة.`, `Removed ${num(removed.entries + removed.deployments + removed.scratchpads)} items.`));
    App.open('home');
  } catch (error) {
    toast(vaultError(error.message));
  }
};
