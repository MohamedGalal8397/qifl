'use strict';
// The lock screen and the desk: launcher, the middle that opens screens, and the side cards.

const LAUNCH = ['home', 'accounts', 'notes', 'favorites', 'bills', 'spending', 'reports', 'security', 'masar', 'settings'];

const HOME = { icon: 'home', color: 'c-brand', title: () => t('الرئيسية', 'Home'), sub: () => t('اللي محتاج انتباهك', 'What needs you') };
const viewOf = name => (name === 'home' ? HOME : Views[name]);

// ---- The lock screen ----

let gateMode = 'unlock';

function applyGate() {
  const creating = gateMode === 'create';
  $('confirmField').hidden = !creating;
  $('confirmPassword').required = creating;
  $('password').autocomplete = creating ? 'new-password' : 'current-password';
  $('forgotPassword').hidden = gateMode !== 'unlock';
  $('startFresh').hidden = gateMode !== 'legacy';
  $('unlockButton').textContent = creating ? t('اعمل الخزنة', 'Create the vault') : gateMode === 'legacy' ? t('انقل خزنتك القديمة', 'Move your old vault') : t('افتح', 'Open');
  $('gateHint').textContent = creating
    ? t('اختار كلمة سر للخزنة الجديدة. مفيش حاجة ترجّعها غير رمز الاسترداد.', 'Choose a password for the new vault. Only the recovery code can bring it back.')
    : gateMode === 'legacy'
      ? t('لقينا خزنة النسخة القديمة. اكتب كلمة سرها عشان تتنقل، والملف القديم هيفضل زي ما هو.', 'We found the old version’s vault. Type its password to move it; the old file stays as it is.')
      : t('اكتب كلمة السر عشان تفتح.', 'Type the password to open.');
  $('showPassword').innerHTML = icon($('password').type === 'password' ? 'eye' : 'eyeOff');
  $('showPassword').title = t('اظهر كلمة السر', 'Show the password');
  $('gateLang').textContent = S.lang === 'ar' ? 'English' : 'العربية';
  if (!$('linkWaiting').hidden) showWaitingLink();
  showStrength();
}

function showStrength() {
  const meter = $('strengthMeter'),
    p = $('password').value;
  meter.hidden = gateMode !== 'create' || !p;
  if (meter.hidden) return;
  const level = M.strength(p);
  meter.dataset.level = level;
  meter.textContent = { weak: t('ضعيفة', 'Weak'), fair: t('مقبولة', 'Fair'), strong: t('قوية', 'Strong') }[level];
}

/** A qifl:// link that arrives while the vault is locked waits in Rust until it opens. */
function showWaitingLink() {
  $('linkWaiting').hidden = false;
  $('linkWaiting').textContent = t('فيه لينك من مسار مستنيك. افتح الخزنة وهيتفتح.', 'A link from Masar is waiting. Open the vault and it opens.');
}

async function startGate() {
  $('unlockButton').disabled = true;
  try {
    await desktopVault.onLocked(() => location.reload());
    await desktopVault.onAutoLock(keepDraft);
    await desktopVault.onQuickCapture(() => (S.db ? quickCapture() : null));
    await desktopVault.onDeepLink(() => (S.db ? takeLink() : showWaitingLink()));
    const info = await desktopVault.status();
    if (info.status === 'unlocked') return void (await desktopVault.lockAll());
    gateMode = info.status === 'locked' ? 'unlock' : info.status === 'legacy' ? 'legacy' : 'create';
    applyGate();
  } catch {
    $('gateError').textContent = t('مش قادر أقرا البيانات. شوف صلاحيات فولدر البيانات أو استرجع نسخة احتياطية.', 'Could not read the data. Check the data folder’s permissions or restore a backup.');
  } finally {
    $('unlockButton').disabled = false;
    $('password').focus();
  }
}

$('password').addEventListener('input', showStrength);
$('showPassword').onclick = () => {
  const p = $('password');
  p.type = p.type === 'password' ? 'text' : 'password';
  $('confirmPassword').type = p.type;
  $('showPassword').setAttribute('aria-pressed', String(p.type === 'text'));
  applyGate();
};
$('gateLang').onclick = () => {
  setLang(S.lang === 'ar' ? 'en' : 'ar');
  applyGate();
};
$('startFresh').onclick = () => {
  gateMode = 'create';
  applyGate();
};
$('gateRestore').onchange = event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (file) restoreFile(file, { fromGate: true });
};
$('forgotPassword').onclick = () =>
  modal({
    title: t('رجّع الخزنة برمز الاسترداد', 'Recover with the code'),
    size: 'narrow',
    body: `<p class="muted">${t('البيانات بتفضل زي ما هي. هتاخد رمز جديد، لأن كل رمز بيشتغل مرة واحدة.', 'Your data stays as it is. You get a new code, as each one works once.')}</p><label class="f">${t('رمز الاسترداد', 'Recovery code')}<input class="field ltr" name="code" required autofocus autocomplete="off"></label><label class="f">${t('كلمة سر جديدة', 'New password')}<input class="field ltr" name="password" type="password" required minlength="8"></label><label class="f">${t('اكتبها تاني', 'Type it again')}<input class="field ltr" name="confirm" type="password" required minlength="8"></label>`,
    actions: [
      { label: t('إلغاء', 'Cancel'), value: 'cancel' },
      { label: t('رجّعها', 'Recover'), kind: 'primary', submit: true }
    ],
    submit: async v => {
      if (v.password !== v.confirm) {
        toast(t('الكلمتين مش زي بعض.', 'The passwords do not match.'));
        return false;
      }
      const fresh = await desktopVault.recover(v.code.trim(), v.password, null);
      await showRecoveryCode(fresh);
      location.reload();
    }
  });

$('unlockForm').onsubmit = async event => {
  event.preventDefault();
  $('gateError').textContent = '';
  const password = $('password').value;
  if (gateMode === 'create' && password !== $('confirmPassword').value) {
    $('gateError').textContent = t('الكلمتين مش زي بعض.', 'The passwords do not match.');
    return;
  }
  const button = $('unlockButton');
  button.disabled = true;
  button.classList.add('busy');
  try {
    if (gateMode === 'create') {
      enter(await desktopVault.create(password));
      offerRecovery(password);
    } else if (gateMode === 'legacy') {
      const report = await desktopVault.importLegacy(password);
      enter(await desktopVault.read());
      offerRecovery(password);
      toast(report.duressReset ? t('الخزنة اتنقلت. ظبّط كلمة سر الطوارئ تاني من الإعدادات.', 'Moved. Set the duress password again in Settings.') : t('الخزنة اتنقلت بأمان.', 'The vault moved safely.'));
    } else {
      enter(await desktopVault.unlock(password));
      const { recoveredFrom, hasRecovery } = await desktopVault.status();
      if (recoveredFrom) toast(t('ملف الخزنة كان بايظ، فاتفتح من آخر نسخة سليمة.', 'The vault file was damaged, so it opened from the last good copy.'));
      else if (!hasRecovery) toast(t('لسه ماعملتش رمز استرداد.', 'You have no recovery code yet.'), { label: t('اعمله', 'Make one'), run: () => Act.newRecovery() });
    }
  } catch (error) {
    S.db = null;
    $('gateError').textContent = vaultError(error.message);
  } finally {
    button.disabled = false;
    button.classList.remove('busy');
  }
};

async function offerRecovery(password) {
  try {
    await showRecoveryCode(await desktopVault.newRecoveryCode(password));
  } catch {
    toast(t('لسه ماعملتش رمز استرداد. اعمله من الإعدادات.', 'No recovery code yet. Make one in Settings.'));
  }
}

function enter(data) {
  S.db = data;
  S.db.noteFolders ||= [];
  S.db.transactions ||= [];
  S.db.expenses ||= [];
  $('password').value = $('confirmPassword').value = '';
  $('gate').hidden = true;
  $('app').hidden = false;
  window.applyPrivacyDefault?.(settings().defaultPrivacyMode);
  desktopVault.setCaptureProtection(settings().captureProtection !== false).catch(() => {});
  S.view = 'home';
  S.params = {};
  App.render();
  restoreDraft();
  takeLink();
  const m = masarSettings();
  if (m.enabled)
    desktopVault.masar.status(m.port).then(
      on => {
        S.masarOnline = on;
        App.refreshSide();
      },
      () => {}
    );
}

// ---- Auto-lock keeps typed text (inside the encrypted vault) ----

async function keepDraft() {
  try {
    const draft = S.draft?.();
    if (draft) {
      if (draft.id === undefined) delete draft.id;
      await commit(db => (db.formDraft = draft));
    }
    await settle();
  } catch {}
}

async function restoreDraft() {
  const draft = S.db.formDraft;
  if (!draft) return;
  await commit(db => (db.formDraft = null));
  toast(t('رجّعنالك اللي كنت بتكتبه قبل ما تتقفل.', 'Here is what you were typing before it locked.'));
  if (draft.kind === 'credential') openAccount(draft.id || null, draft);
  else openNote(draft.id || null, draft);
}

// ---- qifl:// links from Masar ----

async function takeLink() {
  const link = await desktopVault.takeDeepLink().catch(() => null);
  $('linkWaiting').hidden = true;
  if (!link) return;
  const [kind, id] = link.split('/');
  if (kind === 'new') {
    App.open('notes');
    return openNote(null, null, { paste: true });
  }
  if (kind === 'pay') {
    const e = S.db.expenses.find(x => x.id === id);
    if (!e) return toast(t('الالتزام ده مش موجود.', 'That obligation is not here.'));
    const next = M.overdue([e])[0] || M.upcoming([e], 400)[0];
    return App.open('bills', { focus: id, month: (next?.date || M.localDate()).slice(0, 7) });
  }
  const e = S.db.entries.find(x => x.id === id);
  if (!e) return toast(t('العنصر ده مش موجود في الخزنة.', 'That item is not in the vault.'));
  App.open(e.kind === 'credential' ? 'accounts' : 'notes', { focus: id });
  if (e.kind === 'credential') openAccount(id);
  else openNote(id);
}

// ---- Quick capture (Ctrl+Alt+D anywhere) ----

async function quickCapture() {
  if (document.querySelector('dialog[open]')) return;
  const m = masarSettings();
  await modal({
    title: t('سجّل بسرعة', 'Quick capture'),
    body: `<textarea class="field" name="text" rows="5" required dir="auto" autofocus placeholder="${t('فكرة، مهمة، أو سر يتحفظ هنا…', 'An idea, a task, or a secret to keep here…')}"></textarea><p class="muted" data-hint></p>`,
    actions: [
      { label: t('احفظه هنا', 'Keep it here'), value: 'here', submit: true },
      m.enabled && { label: t('ابعته لمسار', 'Send to Masar'), value: 'masar', kind: 'masar', submit: true, id: 'toMasar' }
    ].filter(Boolean),
    onOpen: dialog => {
      const text = dialog.querySelector('textarea'),
        hint = dialog.querySelector('[data-hint]'),
        send = dialog.querySelector('#toMasar');
      text.addEventListener('input', () => {
        const secret = !!M.secretReason(text.value);
        hint.textContent = secret ? t('ده شكله سر، فهيتحفظ هنا بس.', 'This looks like a secret, so it stays here.') : '';
        if (send) send.disabled = secret;
      });
    },
    submit: async (values, dialog, which) => {
      const text = values.text.trim();
      if (which === 'masar' && !M.secretReason(text)) {
        await desktopVault.masar.inbox(m.port, text);
        toast(t('اتبعتت لصندوق الوارد في مسار.', "Sent to Masar's Inbox."));
        return 'sent';
      }
      const now = new Date().toISOString();
      const ok = await commit(db =>
        db.entries.push({ id: crypto.randomUUID(), kind: 'note', noteType: 'text', title: text.split('\n')[0].slice(0, 60), body: text, folderId: '', url: '', username: '', secret: '', environment: '', favorite: false, createdAt: now, updated: now })
      );
      if (!ok) return false;
      toast(t('اتحفظت كملاحظة آمنة.', 'Kept as a secure note.'));
    }
  });
}

// ---- The desk ----

const App = {
  open(name, params = {}) {
    if (name !== 'home' && !Views[name]) name = 'home';
    S.view = name;
    S.params = params;
    App.render();
    window.scrollTo({ top: 0 });
    $('middle').querySelector('.view-h h1, .hero h1')?.focus({ preventScroll: true });
  },
  back() {
    if (S.view !== 'home') App.open('home');
  },
  render() {
    if (!S.db) return;
    renderTop();
    renderRail();
    renderMiddle();
    App.refreshSide();
  },
  /** After a change: everything but the open screen's toolbar, so typing keeps its focus. */
  refresh() {
    if (!S.db) return;
    renderRail();
    const list = $('viewList');
    if (list && S.view !== 'home') {
      list.innerHTML = Views[S.view].list(S.params);
      sizeBars(list);
      const pill = $('middle').querySelector('.view-h .count-pill');
      if (pill) pill.textContent = num(Views[S.view].count?.() || 0);
    } else renderMiddle();
    App.refreshSide();
  },
  refreshSide() {
    if (S.db) $('side').innerHTML = sideCards();
  }
};

function renderTop() {
  const dark = document.documentElement.dataset.theme === 'dark';
  $('topbar').innerHTML = `<button class="brand-mark" data-open="home"><img src="icons/app-icon.png" alt=""><span><b>${t('قفل', 'Qifl')}</b><small>${t('خزنتك على الجهاز ده', 'Your vault on this PC')}</small></span></button>
    <button class="search-btn grow" data-act="palette">${icon('search')}<span>${t('دوّر أو افتح…', 'Search or open…')}</span><kbd>Ctrl K</kbd></button>
    <span class="save-state" id="saveState" data-state="saved"><i></i><span>${t('محفوظة ومتشفّرة', 'Saved, encrypted')}</span></span>
    <button class="icon-btn" data-act="quick" title="${t('سجّل بسرعة (Ctrl+Alt+D)', 'Quick capture (Ctrl+Alt+D)')}">${icon('plus')}</button>
    <button class="icon-btn" data-act="lang" title="${S.lang === 'ar' ? 'English' : 'العربية'}">${icon('globe')}</button>
    <button class="icon-btn" data-act="theme" title="${t('فاتح / غامق', 'Light / dark')}">${icon(dark ? 'sun' : 'moon')}</button>
    <button class="btn small" data-act="lock" title="Ctrl+L">${icon('lock')}${t('اقفل', 'Lock')}</button>`;
}

function launchButton(name) {
  const v = viewOf(name);
  if (v.hidden?.()) return '';
  const n = v.count?.() || 0;
  const badge = n && (v.countBad || name === 'masar') ? `<span class="dot-count">${num(n)}</span>` : '';
  return `<button class="launch" data-open="${name}" ${S.view === name ? 'aria-current="page"' : ''} title="${esc(v.title())}"><span class="tile ${v.color}">${icon(v.icon)}</span><span><b>${esc(v.title())}</b><small>${esc(v.sub())}</small></span>${badge}</button>`;
}

function renderRail() {
  $('rail').innerHTML = `${LAUNCH.filter(n => n !== 'settings').map(launchButton).join('')}<div class="rail-foot">${launchButton('settings')}</div>`;
}

function renderMiddle() {
  const mid = $('middle');
  if (S.view === 'home') mid.innerHTML = homeDesk();
  else {
    const v = Views[S.view];
    const n = v.count?.();
    mid.innerHTML = `<section class="view panel"><div class="view-h"><button class="back" data-open="home">${icon('back', 'flip')}${t('الرئيسية', 'Home')}</button><span class="tile ${v.color}">${icon(v.icon)}</span><h1 tabindex="-1">${esc(v.title())}${n ? ` <span class="count-pill">${num(n)}</span>` : ''}</h1>${v.actions?.() || ''}</div><div class="view-b">${v.toolbar?.(S.params) || ''}<div id="viewList">${v.list(S.params)}</div></div></section>`;
  }
  sizeBars(mid);
}

// ---- Home ----

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? t('صباح الخير', 'Good morning') : h < 18 ? t('أهلًا', 'Hello') : t('مساء الخير', 'Good evening');
}

function attention() {
  const rows = [];
  const late = M.overdue(S.db.expenses);
  if (late.length) rows.push({ icon: 'bill', color: 'c-pink', title: t(`${num(late.length)} قسط متأخر`, `${num(late.length)} late payments`), sub: money(M.sum(late)), open: 'bills' });
  const soon = M.upcoming(S.db.expenses, 3);
  if (soon.length) rows.push({ icon: 'calendar', color: 'c-amber', title: t(`${num(soon.length)} فاتورة في التلات أيام الجايين`, `${num(soon.length)} bills in the next three days`), sub: esc(soon.map(o => o.title).slice(0, 3).join(S.lang === 'ar' ? '، ' : ', ')), open: 'bills' });
  const health = M.passwordHealth(S.db.entries);
  if (health.size) rows.push({ icon: 'key', color: 'c-gold', title: t(`${num(health.size)} باسورد محتاج يتغير`, `${num(health.size)} passwords need a change`), sub: t('قديم أو متكرر أو ضعيف', 'Old, reused or weak'), open: 'accounts', params: { health: '1' } });
  const info = S.db.vaultInfo || {};
  const backupAge = (Date.now() - Date.parse(info.lastBackupAt || 0)) / 86400000;
  if (!(backupAge < 30)) rows.push({ icon: 'shield', color: 'c-slate', title: t('اعمل نسخة احتياطية', 'Make a backup'), sub: t('آخر نسخة: ', 'Last backup: ') + ago(info.lastBackupAt), act: 'backup' });
  if (M.hasMoved(S.db)) rows.push({ icon: 'masar', color: 'c-masar', title: t('فيه شغل مكانه مسار', 'Some work belongs in Masar'), sub: t('روابط واجتماعات ومهام وdeploys', 'Links, meetings, tasks and deploys'), open: 'masar' });
  const failed = securityRows().find(r => r.action === 'UNLOCK' && r.metadata?.failedBefore);
  if (failed && Date.now() - Date.parse(failed.timestamp) < 7 * 86400000) rows.push({ icon: 'alert', color: 'c-pink', title: t('محاولات فتح غلط', 'Wrong password tries'), sub: esc(fmtDate(failed.timestamp, true)), open: 'security' });
  return rows;
}

function homeDesk() {
  const rows = attention();
  const acc = S.db.entries.filter(e => e.kind === 'credential');
  const notes = S.db.entries.filter(e => e.kind === 'note').length;
  const recent = [...acc].sort((a, b) => String(b.updated).localeCompare(String(a.updated))).slice(0, 6);
  const health = M.passwordHealth(S.db.entries);
  const month = M.monthKey();
  const f = M.finance(S.db, `${month}-01`, M.lastDay(month));
  const today = new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
  const attentionRow = r =>
    `<div class="attention-row"><span class="tile ${r.color}">${icon(r.icon)}</span><div class="grow"><b>${r.title}</b><small>${r.sub}</small></div><button class="btn small" ${r.act ? `data-act="${r.act}"` : `data-open="${r.open}"${r.params ? ` data-params="${esc(JSON.stringify(r.params))}"` : ''}`}>${t('افتح', 'Open')}</button></div>`;
  return `<nav class="launcher-card panel"><div class="grid">${LAUNCH.filter(n => n !== 'home').map(launchButton).join('')}</div></nav>
    <section class="hero panel"><span class="tile c-brand">${icon('lock')}</span><div class="grow"><h1 tabindex="-1">${greeting()}</h1><p>${esc(today)} · ${t(`${num(acc.length)} حساب و${num(notes)} ملاحظة`, `${num(acc.length)} accounts and ${num(notes)} notes`)}</p></div>
    <button class="btn" data-act="newNote">${icon('note')}${t('ملاحظة', 'Note')}</button><button class="btn primary" data-act="newAccount">${icon('plus')}${t('حساب', 'Account')}</button></section>
    <div class="home-grid">
      <section class="panel wide">${cardHead({ iconName: 'alert', color: rows.length ? 'c-amber' : 'c-teal', title: t('محتاج انتباهك', 'Needs you'), count: rows.length })}<div class="card-b">${rows.length ? rows.map(attentionRow).join('') : quiet(t('كله تمام. مفيش حاجة مستنياك.', 'All good. Nothing is waiting for you.'))}</div></section>
      <section class="panel">${cardHead({ iconName: 'key', color: 'c-teal', title: t('آخر الحسابات', 'Recent accounts'), actions: `<button class="btn ghost small" data-open="accounts">${t('الكل', 'All')}</button>` })}<div class="card-b"><div class="items">${recent.length ? recent.map(e => accountRow(e, health)).join('') : quiet(t('لسه مفيش حسابات.', 'No accounts yet.'))}</div></div></section>
      <section class="panel">${cardHead({ iconName: 'wallet', color: 'c-pink', title: t('فلوس الشهر', 'This month’s money'), actions: `<button class="btn ghost small" data-open="reports">${t('التقارير', 'Reports')}</button>` })}<div class="card-b"><div class="stats">${stat(t('صرفت', 'Spent'), money(f.spent, true))}${stat(t('اتدفع من الالتزامات', 'Obligations paid'), money(f.paid, true), '', 'ok')}${stat(t('لسه عليك', 'Still due'), money(f.pending, true), '', Object.keys(f.overdue).length ? 'bad' : '')}</div><button class="btn small" data-act="newSpend">${icon('plus')}${t('صرفت', 'I spent')}</button></div></section>
    </div>`;
}

// ---- Side cards ----

function sideCards() {
  const favs = S.db.entries.filter(e => e.favorite && ['credential', 'note'].includes(e.kind)).slice(0, 8);
  const soon = M.upcoming(S.db.expenses, 14).slice(0, 6);
  const late = M.overdue(S.db.expenses);
  const events = securityRows().slice(0, 5);
  const m = masarSettings();
  const favRow = e =>
    `<div class="list-row clickable" data-act="${e.kind === 'credential' ? 'editAccount' : 'editNote'}" data-id="${esc(e.id)}"><span class="tile letter ${colorOf(e.title)}">${letter(e.title)}</span><div class="grow"><b data-user-content>${esc(e.title)}</b><small>${e.kind === 'credential' ? esc(e.imported ? '' : e.username || M.hostOf(e.url) || '') : esc(noteLabel(e.noteType))}</small></div>${
      e.kind === 'credential' && (e.secret || e.lockedProduction) ? `<div class="actions"><button class="icon-btn" data-act="copyPass" data-id="${esc(e.id)}" title="${t('انسخ الباسورد', 'Copy password')}">${icon('copy')}</button></div>` : ''
    }</div>`;
  const billRows =
    (late.length ? `<div class="list-row clickable" data-open="bills"><span class="tile c-pink">${icon('alert')}</span><div class="grow"><b>${t(`${num(late.length)} متأخر`, `${num(late.length)} late`)}</b><small>${money(M.sum(late))}</small></div></div>` : '') +
    soon.map(o => `<div class="list-row"><div class="grow"><b data-user-content>${esc(o.title)}</b><small>${esc(whenDue(o.date))} · ${M.amount(o.amount)} ${esc(o.currency)}</small></div><div class="actions"><button class="icon-btn" data-act="pay" data-id="${esc(o.id)}" data-date="${o.date}" title="${t('دفعت', 'Paid')}">${icon('check')}</button></div></div>`).join('');
  return `
    <section class="panel">${cardHead({ iconName: 'star', color: 'c-gold', title: t('المفضلة', 'Favourites') })}<div class="card-b">${favs.length ? favs.map(favRow).join('') : quiet(t('النجمة جنب أي حساب بتثبّته هنا.', 'The star next to an account pins it here.'))}</div></section>
    <section class="panel">${cardHead({ iconName: 'bill', color: late.length ? 'c-pink' : 'c-amber', title: t('الفواتير الجاية', 'Bills ahead'), actions: `<button class="btn ghost small" data-open="bills">${t('الكل', 'All')}</button>` })}<div class="card-b">${billRows || quiet(t('مفيش فواتير في الأسبوعين الجايين.', 'No bills in the next two weeks.'))}</div></section>
    <section class="panel">${cardHead({ iconName: 'shield', color: 'c-slate', title: t('الأمان', 'Security'), actions: `<button class="btn ghost small" data-open="security">${t('السجل', 'Log')}</button>` })}<div class="card-b">${events.length ? events.map(auditLine).join('') : quiet(t('لسه مفيش أحداث.', 'No events yet.'))}</div></section>
    ${
      m.enabled
        ? `<section class="panel">${cardHead({ iconName: 'masar', color: 'c-masar', title: t('مسار', 'Masar'), sub: S.masarOnline === null ? '' : S.masarOnline ? t('شغال ومتوصل', 'Running and reachable') : t('مش شغال دلوقتي', 'Not running now') })}<div class="card-b"><button class="btn small masar" data-act="quick">${icon('send')}${t('ابعت فكرة لصندوق الوارد', 'Send an idea to the Inbox')}</button></div></section>`
        : ''
    }`;
}

// ---- The palette (Ctrl+K): open a screen or an item ----

Act.palette = () => {
  const views = LAUNCH.filter(n => !viewOf(n).hidden?.()).map(n => ({ kind: 'view', id: n, title: viewOf(n).title(), sub: viewOf(n).sub(), icon: viewOf(n).icon, color: viewOf(n).color }));
  const items = S.db.entries
    .filter(e => ['credential', 'note'].includes(e.kind))
    .map(e => ({ kind: e.kind, id: e.id, title: e.title, sub: e.kind === 'credential' ? (e.imported ? '' : e.username) || M.hostOf(e.url) : noteLabel(e.noteType), icon: e.kind === 'credential' ? 'key' : 'note', color: e.kind === 'credential' ? 'c-teal' : 'c-indigo' }));
  const bills = S.db.expenses.map(e => ({ kind: 'bill', id: e.id, title: e.title, sub: `${M.amount(e.amount)} ${e.currency}`, icon: 'bill', color: 'c-amber' }));
  const all = [...views, ...items, ...bills];
  let shown = [],
    at = 0,
    chosen = null;
  modal({
    title: t('دوّر أو افتح', 'Search or open'),
    body: `<input class="field" type="search" data-q autofocus placeholder="${t('اسم حساب أو ملاحظة أو شاشة…', 'An account, a note or a screen…')}"><div class="palette-list" role="listbox"></div><p class="palette-hint">${t('↑↓ للتنقل · Enter للفتح · Esc للقفل', '↑↓ to move · Enter to open · Esc to close')}</p>`,
    onOpen: dialog => {
      const q = dialog.querySelector('[data-q]'),
        list = dialog.querySelector('.palette-list'),
        close = dialog.querySelector('[data-close]');
      const pick = row => {
        chosen = row;
        close.click();
      };
      const draw = () => {
        const s = q.value.trim().toLowerCase();
        shown = (s ? all.filter(r => `${r.title} ${r.sub || ''}`.toLowerCase().includes(s)) : views).slice(0, 30);
        at = Math.min(at, Math.max(0, shown.length - 1));
        list.innerHTML = shown.length
          ? shown.map((r, i) => `<div class="list-row clickable" role="option" data-i="${i}" aria-selected="${i === at}"><span class="tile ${r.color}">${icon(r.icon)}</span><div class="grow"><b data-user-content>${esc(r.title)}</b><small>${esc(r.sub || '')}</small></div></div>`).join('')
          : quiet(t('مفيش نتايج.', 'No results.'));
      };
      q.addEventListener('input', () => {
        at = 0;
        draw();
      });
      q.addEventListener('keydown', e => {
        if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && shown.length) {
          e.preventDefault();
          at = (at + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
          draw();
          list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          if (shown[at]) pick(shown[at]);
        }
      });
      list.onclick = e => {
        const row = e.target.closest('[data-i]');
        if (row) pick(shown[Number(row.dataset.i)]);
      };
      draw();
    }
  }).then(() => {
    if (!chosen) return;
    if (chosen.kind === 'view') App.open(chosen.id);
    else if (chosen.kind === 'credential') openAccount(chosen.id);
    else if (chosen.kind === 'note') openNote(chosen.id);
    else App.open('bills', { focus: chosen.id });
  });
};

Act.quick = () => quickCapture();
Act.lang = () => changePref('lang', S.lang === 'ar' ? 'en' : 'ar');
Act.theme = () => changePref('theme', document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
Act.lock = async () => {
  await settle();
  await desktopVault.lockAll();
};

// ---- One set of listeners for the whole desk ----

$('app').addEventListener('click', event => {
  // Links open in the browser (bridge.js); they must not also open the row they sit in.
  if (event.target.closest('a[target="_blank"]')) return;
  const open = event.target.closest('[data-open]');
  const act = event.target.closest('[data-act]');
  // The innermost one wins: a button inside a clickable row does its own thing.
  if (act && (!open || open.contains(act))) {
    if (act.tagName !== 'A') event.preventDefault();
    Act[act.dataset.act]?.(act.dataset, act, event);
    return;
  }
  if (open) {
    event.preventDefault();
    let params = {};
    try {
      params = open.dataset.params ? JSON.parse(open.dataset.params) : {};
    } catch {}
    App.open(open.dataset.open, params);
    return;
  }
  const chip = event.target.closest('[data-filter-chip]');
  if (chip) {
    S.params[chip.dataset.filterChip] = chip.dataset.value;
    renderMiddle();
  }
});
$('app').addEventListener('input', event => {
  const f = event.target.closest('[data-filter]');
  if (!f) return;
  S.params[f.dataset.filter] = f.value;
  if (f.tagName === 'SELECT' || f.type === 'month') return renderMiddle();
  const list = $('viewList');
  if (list) {
    list.innerHTML = Views[S.view].list(S.params);
    sizeBars(list);
  }
});
$('app').addEventListener('change', event => {
  const el = event.target;
  if (el.dataset.setting) changeSetting(el.dataset.setting, el.value);
  if (el.dataset.pref) changePref(el.dataset.pref, el.value);
  if (el.matches('[data-restore]') && el.files[0]) restoreFile(el.files[0]);
  if (el.matches('[data-import]') && el.files.length) importFiles([...el.files]);
  if (el.type === 'file') el.value = '';
});
$('app').addEventListener('keydown', event => {
  const card = event.target.closest('.note-card, .item.clickable');
  if (card && event.target === card && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    card.click();
  }
});
document.addEventListener('keydown', event => {
  if (!S.db || $('app').hidden) return;
  const ctrl = event.ctrlKey || event.metaKey;
  const dialogOpen = !!document.querySelector('dialog[open]');
  const key = event.key.toLowerCase();
  if (ctrl && key === 'k' && !dialogOpen) {
    event.preventDefault();
    Act.palette();
  } else if (ctrl && key === 'l' && !dialogOpen) {
    event.preventDefault();
    Act.lock();
  } else if (event.key === 'Escape' && !dialogOpen && !document.querySelector('.menu')) App.back();
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if ((localStorage.getItem('qifl.theme') || 'system') === 'system') {
    applyTheme('system');
    if (S.db) renderTop();
  }
});

window.pagePrivacy?.configure({
  saveDefault: mode => commit(() => (settings().defaultPrivacyMode = mode)),
  isUnlocked: () => !!S.db
});

translateStatic();
applyGate();
startGate();
