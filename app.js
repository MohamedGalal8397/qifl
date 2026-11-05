'use strict';
const $ = id => document.getElementById(id);
const sections = [
  ['all', '⌂', 'نظرة عامة'],
  ['favorite', '☆', 'المفضلة'],
  ['link', '↗', 'الروابط'],
  ['credential', '⚿', 'الحسابات وكلمات المرور'],
  ['meeting', '▦', 'الاجتماعات'],
  ['note', '▤', 'الملاحظات'],
  ['expenses', '◷', 'المصروفات']
];
const types = sections.slice(2, -1);
let db = null,
  view = 'all',
  writeQueue = Promise.resolve(),
  saving = 0;
const esc = s =>
  String(s ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const credentialTokens = {};
const fmtAmount = n => VaultFeatures.amount(n);
const fmt = n => new Intl.NumberFormat(locale(), { maximumFractionDigits: 2 }).format(n);
const toast = message => {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => ($('toast').hidden = true), 4000);
};
const errorText = message => window.vaultError(message);
function migrateSections(data) {
  let changed = false;
  for (const entry of data.entries) {
    if (['query', 'task'].includes(entry.kind)) {
      entry.noteType = entry.kind;
      entry.kind = 'note';
      changed = true;
    }
    if (entry.kind === 'note' && !['query', 'task', 'other'].includes(entry.noteType)) {
      entry.noteType = 'other';
      changed = true;
    }
    if (entry.kind === 'social') {
      entry.kind = 'credential';
      changed = true;
    }
  }
  return changed;
}
function save() {
  const snapshot = structuredClone(db);
  saving++;
  $('saveStatus').textContent = 'جارٍ الحفظ…';
  const task = writeQueue.then(async () => {
    const result = await desktopVault.write(snapshot, credentialTokens);
    if (db) db = result;
  });
  writeQueue = task.catch(() => {});
  return task
    .then(
      () => {
        $('saveStatus').textContent = '✓ كل تغييراتك محفوظة ومشفرة محليًا';
      },
      error => {
        $('saveStatus').textContent = 'تعذر الحفظ — صدّر نسخة احتياطية الآن';
        throw error;
      }
    )
    .finally(() => saving--);
}
let gateMode = 'unlock';
// A rough guide only. Length counts for far more than symbols.
function passwordStrength(password) {
  const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter(r => r.test(password)).length;
  const repeated = new Set(password).size < 5;
  if (password.length < 10 || kinds < 2 || repeated) return 'weak';
  return password.length >= 14 && kinds >= 3 ? 'strong' : 'fair';
}
const strengthLabels = { weak: 'كلمة مرور ضعيفة', fair: 'كلمة مرور مقبولة', strong: 'كلمة مرور قوية' };
function showStrength() {
  const meter = $('strengthMeter'),
    password = $('password').value;
  meter.hidden = gateMode !== 'create' || !password;
  if (meter.hidden) return;
  const level = passwordStrength(password);
  meter.dataset.level = level;
  meter.textContent = strengthLabels[level];
}
$('password').addEventListener('input', showStrength);
function applyGateMode() {
  const creating = gateMode === 'create';
  $('confirmField').hidden = !creating;
  $('confirmPassword').required = creating;
  $('password').autocomplete = creating ? 'new-password' : 'current-password';
  $('forgotPassword').hidden = gateMode !== 'unlock';
  $('startFresh').hidden = gateMode !== 'legacy';
  showStrength();
  $('unlockButton').textContent =
    gateMode === 'create' ? 'أنشئ دفترك ←' : gateMode === 'legacy' ? 'استورد دفترك ←' : 'افتح مساحتك ←';
  $('gateHint').textContent =
    gateMode === 'create'
      ? 'أنشئ كلمة مرور لدفترك الجديد، وابدأ ترتيب يومك.'
      : gateMode === 'legacy'
        ? 'لقينا دفترك من النسخة القديمة. أدخل كلمة مروره لنقله، والملف القديم هيفضل زي ما هو.'
        : 'دفترك في انتظارك. أدخل كلمة المرور للمتابعة.';
}
async function initStorage() {
  $('unlockButton').disabled = true;
  try {
    await desktopVault.onLocked(() => location.reload());
    await desktopVault.onScratchKept(() => toast('تعذر حفظ المسودة، فالمسودة فضلت مفتوحة.'));
    const info = await desktopVault.status();
    if (info.status === 'unlocked') {
      await desktopVault.lockAll();
      return;
    }
    gateMode = info.status === 'locked' ? 'unlock' : info.status === 'legacy' ? 'legacy' : 'create';
    applyGateMode();
    $('dataPath').textContent = info.folder;
  } catch {
    $('gateError').textContent =
      'تعذر قراءة البيانات المحفوظة. تحقق من صلاحيات مجلد البيانات أو استعد نسخة احتياطية.';
  } finally {
    $('unlockButton').disabled = false;
  }
}
initStorage();
$('startFresh').onclick = () => {
  gateMode = 'create';
  applyGateMode();
};
// The notebook is already open here, so a failure must not undo that.
async function offerRecoveryCode(password) {
  try {
    showRecoveryCode(await desktopVault.newRecoveryCode(password));
  } catch {
    toast('لسه ماعملتش رمز استرداد. أنشئه من إدارة البيانات.');
  }
}
function enterApp(data) {
  db = data;
  VaultFeatures.migrate(db);
  window.applyPrivacyDefault?.(db.settings.defaultPrivacyMode);
  $('password').value = '';
  $('confirmPassword').value = '';
  $('gate').hidden = true;
  $('app').hidden = false;
  render();
}
$('unlockForm').onsubmit = async e => {
  e.preventDefault();
  $('gateError').textContent = '';
  const password = $('password').value;
  if (gateMode === 'create' && password !== $('confirmPassword').value) {
    $('gateError').textContent = 'كلمتا المرور غير متطابقتين.';
    return;
  }
  $('unlockButton').disabled = true;
  try {
    if (gateMode === 'create') {
      enterApp(await desktopVault.create(password));
      offerRecoveryCode(password);
    } else if (gateMode === 'legacy') {
      const report = await desktopVault.importLegacy(password);
      enterApp(await desktopVault.read());
      offerRecoveryCode(password);
      toast(report.duressReset ? 'تم نقل دفترك. أعد ضبط كلمة مرور الطوارئ من الإعدادات.' : 'تم نقل دفترك بأمان.');
    } else {
      enterApp(await desktopVault.unlock(password));
      const { recoveredFrom, hasRecovery } = await desktopVault.status();
      if (recoveredFrom) toast('ملف الدفتر كان تالفًا، فاتفتح من آخر نسخة سليمة.');
      else if (!hasRecovery) toast('لسه ماعملتش رمز استرداد. أنشئه من إدارة البيانات.');
    }
  } catch (err) {
    db = null;
    $('gateError').textContent = errorText(err.message);
  } finally {
    $('unlockButton').disabled = false;
  }
};
$('nav').innerHTML = sections
  .map(
    ([id, icon, name]) => `<button data-view="${id}"><span class="nav-icon">${icon}</span>${name}</button>`
  )
  .join('');
$('kind').innerHTML = types.map(([id, , name]) => `<option value="${id}">${name}</option>`).join('');
$('today').textContent = new Intl.DateTimeFormat(locale(), {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric'
}).format(new Date());
$('month').value = localDate().slice(0, 7);
$('nav').onclick = e => {
  const b = e.target.closest('[data-view]');
  if (!b) return;
  view = b.dataset.view;
  $('search').value = '';
  render();
};
function stat(label, value, hint, icon) {
  return `<div class="stat"><div class="stat-top">${label}<span class="stat-icon">${icon}</span></div><strong>${value}</strong><small>${hint}</small></div>`;
}
function totals(items) {
  const values = {};
  items.forEach(o => (values[o.currency] = (values[o.currency] || 0) + o.amount));
  return (
    Object.entries(values)
      .map(([c, n]) => `${fmtAmount(n)} <small>${esc(c)}</small>`)
      .join('<br>') || fmt(0)
  );
}
function occurrences(expenses, period, selected) {
  if (!/^\d{4}-\d{2}$/.test(selected)) return [];
  const [year, month] = selected.split('-').map(Number),
    start = period === 'year' ? 1 : month,
    end = period === 'year' ? 12 : month,
    result = [];
  for (const e of expenses) {
    const [sy, sm, sd] = e.due.split('-').map(Number);
    for (let m = start; m <= end; m++) {
      const lastDay = new Date(year, m, 0).getDate();
      const date = `${year}-${String(m).padStart(2, '0')}-${String(Math.min(sd, lastDay)).padStart(2, '0')}`;
      if (date < e.due) continue;
      if (e.repeat === 'once' && (year !== sy || m !== sm)) continue;
      if (e.repeat === 'yearly' && m !== sm) continue;
      result.push({ ...e, date, isPaid: !!e.paid[date] });
    }
  }
  return result.sort((a, b) => a.date.localeCompare(b.date));
}
function render() {
  const expense = view === 'expenses';
  document
    .querySelectorAll('[data-view]')
    .forEach(b => b.classList.toggle('active', b.dataset.view === view));
  const name = sections.find(s => s[0] === view)[2];
  $('crumb').textContent = name;
  $('pageTitle').innerHTML =
    view === 'all' ? 'كل حاجة في مكانها<span>.</span>' : esc(name) + '<span>.</span>';
  $('subtitle').textContent = expense
    ? 'تابع اللي دفعته واللي عليك، شهر بشهر وعلى مدار السنة.'
    : 'احفظ التفاصيل هنا، وارجع لها وقت ما تحتاج.';
  $('overviewBanner').hidden = view !== 'all';
  $('envFilter').hidden = expense;
  $('noteTypeFilter').hidden = view !== 'note';
  ['expensePeriod', 'month', 'expenseStatus'].forEach(id => ($(id).hidden = !expense));
  $('add').textContent = expense ? '＋ إضافة مصروف' : '＋ إضافة جديدة';
  $('listTitle').textContent = expense ? 'التزامات الفترة' : view === 'all' ? 'آخر الإضافات' : 'المحفوظات';
  const all = occurrences(db.expenses, 'month', localDate().slice(0, 7));
  if (expense) {
    const list = occurrences(db.expenses, $('expensePeriod').value, $('month').value);
    $('stats').innerHTML =
      stat('إجمالي المستحق', totals(list), 'المبالغ منفصلة حسب العملة', '◷') +
      stat('تم دفعه', totals(list.filter(o => o.isPaid)), 'أقساط مسجلة كمدفوعة', '✓') +
      stat('متبقي للدفع', totals(list.filter(o => !o.isPaid)), 'التزامات الفترة المختارة', '↗') +
      stat(
        'متأخر',
        totals(list.filter(o => !o.isPaid && o.date < localDate())),
        'تجاوز تاريخ الاستحقاق',
        '!'
      );
    const filtered = list.filter(
      o =>
        VaultFeatures.expenseMatches(o, $('search').value) &&
        ($('expenseStatus').value === 'all' || o.isPaid === ($('expenseStatus').value === 'paid'))
    );
    $('list').innerHTML = filtered.map(expenseCard).join('');
    $('count').textContent = fmt(filtered.length) + ' قسط';
  } else {
    $('stats').innerHTML =
      stat('كل المحفوظات', fmt(db.entries.length), 'كل تفاصيلك في مكان واحد', '▤') +
      stat(
        'مهام متبقية',
        fmt(db.entries.filter(e => e.kind === 'note' && e.noteType === 'task' && !e.done).length),
        'خطوة صغيرة كل يوم',
        '☑'
      ) +
      stat('مصروفات الشهر', totals(all.filter(o => !o.isPaid)), 'متبقي للدفع هذا الشهر', '◷') +
      stat('المفضلة', fmt(db.entries.filter(e => e.favorite).length), 'حاجاتك المهمة قريبة منك', '☆');
    const q = $('search').value.toLowerCase(),
      env = $('envFilter').value;
    const list = db.entries
      .filter(
        e =>
          (view === 'all' || (view === 'favorite' && e.favorite) || e.kind === view) &&
          (view !== 'note' || !$('noteTypeFilter').value || e.noteType === $('noteTypeFilter').value) &&
          (!env || e.environment === env) &&
          (e.title + ' ' + e.body + ' ' + e.environment + ' ' + e.url + ' ' + e.username)
            .toLowerCase()
            .includes(q)
      )
      .sort((a, b) => b.updated.localeCompare(a.updated));
    $('list').innerHTML = list.map(entryCard).join('');
    $('count').textContent = fmt(list.length) + ' عنصر';
  }
  if (!$('list').innerHTML)
    $('list').innerHTML =
      '<div class="empty"><b>مساحة لتفاصيلك الجديدة</b>أضف أول عنصر من الزر بالأعلى، أو عدّل البحث والفلاتر.</div>';
}
function safeURL(url) {
  try {
    const u = new URL(url);
    return ['https:', 'http:'].includes(u.protocol) ? u.href : '';
  } catch {
    return '';
  }
}
function entryCard(e) {
  const type = types.find(t => t[0] === e.kind),
    url = safeURL(e.url);
  return `<article class="card ${e.kind === 'note' && e.noteType === 'task' && e.done ? 'done' : ''}"><div class="card-top"><span class="badge green">${type[1]} <span>${e.kind === 'note' ? noteTypeLabel(e.noteType) : type[2]}</span></span><span class="badge">${esc(e.environment)}</span></div><h3 data-user-content dir="auto">${e.favorite ? '☆ ' : ''}${esc(e.title)}</h3><div class="preview" data-user-content ${e.kind === 'note' && e.noteType === 'query' ? 'dir="auto"' : ''}>${e.kind === 'credential' || e.imported ? esc(tr('محتوى خاص — افتح العنصر لعرضه')) : esc(e.body.slice(0, 220) || e.url || tr('بدون تفاصيل إضافية'))}</div>${e.kind === 'meeting' ? `<p class="help">${esc(e.meetingStatus || 'PROCESSING')} | ${esc(e.meetingFrequency === 'DAILY' ? 'Daily | ' + e.meetingTime : '')}</p>` : ''}${e.date ? `<p class="help">◷ ${esc(e.date.replace('T', ' · '))}</p>` : ''}<div class="card-bottom"><span>${esc(e.updated.slice(0, 10))}</span><div class="card-actions">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">فتح ↗</a>` : ''}${e.kind === 'note' && e.noteType === 'task' ? `<button data-action="done" data-id="${esc(e.id)}">${e.done ? 'إعادة فتح' : '✓ تم'}</button>` : ''}${e.kind === 'note' && e.noteType === 'query' ? `<button data-history="${esc(e.id)}">History</button>` : ''}${e.kind === 'credential' && e.secret ? `<button data-copy="${esc(e.id)}">نسخ كلمة المرور</button>` : ''}<button data-action="edit" data-id="${esc(e.id)}">عرض / تعديل</button><button class="danger" data-action="delete" data-id="${esc(e.id)}" aria-label="حذف">×</button></div></div></article>`;
}
function expenseCard(e) {
  return `<article class="card"><div class="card-top"><span class="badge">${esc(e.category)}</span><span class="badge ${e.isPaid ? 'green' : 'red'}">${e.isPaid ? '✓ مدفوع' : e.date < localDate() ? 'متأخر' : 'مطلوب'}</span></div><h3 data-user-content dir="auto">${esc(e.title)}</h3><div class="amount">${fmtAmount(e.amount)} <small>${esc(e.currency)}</small></div><p class="help">${esc(e.date)} · <span>${{ once: 'مرة واحدة', monthly: 'شهري', yearly: 'سنوي' }[e.repeat]}</span></p><div class="preview" data-user-content dir="auto">${esc(e.note)}</div><div class="card-bottom"><div class="card-actions"><button data-action="pay" data-id="${esc(e.id)}" data-date="${e.date}">${e.isPaid ? 'إلغاء الدفع' : '✓ تسجيل الدفع'}</button><button data-action="editExpense" data-id="${esc(e.id)}">تعديل</button><button class="danger" data-action="deleteExpense" data-id="${esc(e.id)}">حذف</button></div></div></article>`;
}
['search', 'envFilter', 'noteTypeFilter', 'expensePeriod', 'month', 'expenseStatus'].forEach(id =>
  $(id).addEventListener('input', render)
);
function fields() {
  const kind = $('kind').value;
  $('usernameField').hidden = $('secretField').hidden = kind !== 'credential';
  $('urlField').hidden = ['task', 'query', 'note'].includes(kind);
  $('noteTypeField').hidden = kind !== 'note';
  $('dateField').hidden = !(kind === 'meeting' || (kind === 'note' && $('noteType').value === 'task'));
  meetingFields();
}
$('kind').onchange = fields;
$('noteType').onchange = fields;
function openEntry(id, kind, record) {
  $('entryForm').reset();
  $('date').type = 'datetime-local';
  const e = record || db.entries.find(e => e.id === id);
  $('entryId').value = e?.id || '';
  $('kind').value = e?.kind || kind || (types.some(t => t[0] === view) ? view : 'note');
  for (const f of ['title', 'body', 'url', 'username', 'secret', 'date']) $(f).value = e?.[f] || '';
  $('environment').value = e ? e.environment || '' : $('kind').value === 'meeting' ? '' : 'Personal';
  $('favorite').checked = e?.favorite || false;
  $('noteType').value = e?.noteType || 'other';
  $('meetingFrequency').value = e?.meetingFrequency || 'ONCE';
  $('meetingTime').value = e?.meetingTime || (e?.date || '').slice(11, 16);
  $('meetingStatus').value = e?.meetingStatus || 'PROCESSING';
  populateNoteFolders(e?.folderId || '');
  $('editorTitle').textContent = e ? 'عرض وتعديل' : 'إضافة جديدة';
  fields();
  $('editor').showModal();
}
function openExpense(id) {
  $('expenseForm').reset();
  const e = db.expenses.find(e => e.id === id);
  $('expenseId').value = e?.id || '';
  $('expenseTitle').value = e?.title || '';
  $('amount').value = e?.amount || '';
  $('due').value = e?.due || localDate();
  $('repeat').value = e?.repeat || 'once';
  $('currency').value = e?.currency || 'EGP';
  $('category').value = e?.category || 'منزل وفواتير';
  $('expenseNote').value = e?.note || '';
  $('expenseEditor').showModal();
}
$('add').onclick = () => (view === 'expenses' ? openExpense() : openEntry());
$('quickNote').onclick = () => openEntry(null, 'note');
document.querySelectorAll('[data-close]').forEach(b => (b.onclick = () => $(b.dataset.close).close()));
// The close event arrives late; it must not wipe a form that has already been reopened.
$('editor').addEventListener('close', () => {
  if (!$('editor').open) $('entryForm').reset();
});
let commitQueue = Promise.resolve();
function commit(change, dialog) {
  const task = commitQueue.then(async () => {
    const previous = structuredClone(db);
    commit.lastError = '';
    try {
      change();
      migrateSections(db);
      VaultFeatures.validate(db);
      await save();
      if (dialog) $(dialog).close();
      render();
      return true;
    } catch (error) {
      db = previous;
      commit.lastError = errorText(error.message);
      toast(commit.lastError);
      render();
      return false;
    }
  });
  commitQueue = task.catch(() => {});
  return task;
}
$('entryForm').onsubmit = async event => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try {
    const id = $('entryId').value || crypto.randomUUID(),
      old = db.entries.find(e => e.id === id);
    const entry = {
      ...old,
      id,
      kind: $('kind').value,
      noteType: $('noteType').value,
      environment: $('environment').value,
      folderId: $('noteFolder').value,
      meetingFrequency: $('meetingFrequency').value,
      meetingTime: $('meetingTime').value,
      meetingDate: $('date').value.slice(0, 10),
      meetingStatus: $('meetingStatus').value,
      favorite: $('favorite').checked,
      imported: old?.imported || false,
      sourceId: old?.sourceId || '',
      done: old?.done || false,
      updated: new Date().toISOString()
    };
    for (const f of ['title', 'body', 'url', 'username', 'secret', 'date']) entry[f] = $(f).value;
    if (credentialTokens[id]) delete entry.lockedProduction;
    if (entry.kind === 'meeting') {
      try {
        VaultFeatures.meeting(entry);
        entry.date = entry.meetingFrequency === 'DAILY' ? '' : entry.meetingDate + 'T' + entry.meetingTime;
      } catch (error) {
        toast(error.message);
        return;
      }
    }
    await commit(() => {
      db.entries = db.entries.filter(e => e.id !== id);
      db.entries.push(entry);
    }, 'editor');
  } finally {
    button.disabled = false;
  }
};
$('expenseForm').onsubmit = async event => {
  event.preventDefault();
  const id = $('expenseId').value || crypto.randomUUID(),
    old = db.expenses.find(e => e.id === id);
  const expense = {
    id,
    title: $('expenseTitle').value,
    amount: Number($('amount').value),
    currency: $('currency').value,
    due: $('due').value,
    repeat: $('repeat').value,
    category: $('category').value,
    note: $('expenseNote').value,
    paid: old?.paid || {}
  };
  if (
    old &&
    Object.keys(old.paid).length &&
    ['amount', 'currency', 'due', 'repeat'].some(f => old[f] !== expense[f])
  ) {
    toast('للحفاظ على سجل الدفع، أضف مصروفًا جديدًا لتغيير المبلغ أو الجدول.');
    return;
  }
  event.submitter.disabled = true;
  try {
    await commit(() => {
      db.expenses = db.expenses.filter(e => e.id !== id);
      db.expenses.push(expense);
    }, 'expenseEditor');
  } finally {
    event.submitter.disabled = false;
  }
};
$('list').onclick = async event => {
  const b = event.target.closest('[data-action]');
  if (!b) return;
  const { action, id, date } = b.dataset;
  if (action === 'edit') return openEntry(id);
  if (action === 'editExpense') return openExpense(id);
  b.disabled = true;
  try {
    if (action === 'delete' && confirm(tr('حذف هذا العنصر نهائيًا؟')))
      await commit(() => (db.entries = db.entries.filter(e => e.id !== id)));
    if (action === 'deleteExpense' && confirm(tr('حذف المصروف وكل أقساطه وسجل دفعه؟')))
      await commit(() => (db.expenses = db.expenses.filter(e => e.id !== id)));
    if (action === 'done')
      await commit(() => {
        const e = db.entries.find(e => e.id === id);
        e.done = !e.done;
      });
    if (action === 'pay')
      await commit(() => {
        const e = db.expenses.find(e => e.id === id);
        if (e.paid[date]) delete e.paid[date];
        else e.paid[date] = new Date().toISOString();
      });
  } finally {
    b.disabled = false;
  }
};
$('settings').onclick = () => {
  $('autoLock').value = String(db.settings.autoLockMinutes ?? 5);
  $('dataDialog').showModal();
};
$('export').onclick = async () => {
  try {
    await writeQueue;
    const answer = await askBackupPassword('نسخة احتياطية مشفرة', 'كلمة مرور الدفتر');
    if (!answer) return;
    const saved = await desktopVault.exportBackup(answer.password, null, `daftar-backup-${localDate()}.daftar`);
    if (saved) toast('تم حفظ النسخة المشفرة');
  } catch (error) {
    toast(errorText(error.message));
  }
};
async function restore(event) {
  const file = event.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    JSON.parse(text);
    const { status } = await desktopVault.status();
    const hasNotebook = status === 'locked' || status === 'unlocked';
    const answer = await askBackupPassword('استعادة نسخة احتياطية', 'كلمة مرور النسخة', hasNotebook);
    if (!answer) return;
    if (
      hasNotebook &&
      !confirm(tr('استبدال الدفتر الحالي بهذه النسخة؟ هتتحفظ نسخة من الدفتر الحالي في مجلد البيانات.'))
    )
      return;
    await writeQueue;
    await desktopVault.restore(text, answer.password, answer.current || null);
    location.reload();
  } catch (error) {
    toast(errorText(error.message));
  } finally {
    event.target.value = '';
  }
}
$('restore').onchange = restore;
$('gateRestore').onchange = restore;
$('importText').onchange = async event => {
  const files = Array.from(event.target.files);
  if (!files.length) return;
  try {
    const entries = [];
    for (const file of files) {
      if (file.size > 2000000) throw Error('large');
      entries.push({
        id: crypto.randomUUID(),
        kind: importKind(file.name),
        imported: true,
        title: file.name,
        body: await file.text(),
        environment: 'Personal',
        url: '',
        username: '',
        secret: '',
        date: '',
        favorite: false,
        done: false,
        updated: new Date().toISOString()
      });
    }
    if (
      await commit(() => {
        migrateSections({ entries });
        db.entries.push(...entries);
      }, 'dataDialog')
    )
      toast(language === 'en' ? `Imported ${files.length} files` : `تم استيراد ${files.length} ملف`);
  } catch {
    toast('تعذر الاستيراد. الحد الأقصى للملف ٢ ميجابايت.');
  } finally {
    event.target.value = '';
  }
};
$('lock').onclick = async () => {
  await commitQueue;
  await writeQueue;
  await desktopVault.lockAll();
};
function importKind(name) {
  if (/^(accounts|credentials|keys)\.txt$/i.test(name)) return 'credential';
  if (/query|\.sql$/i.test(name)) return 'query';
  if (/zoom|meeting/i.test(name)) return 'meeting';
  return 'note';
}
function askBackupPassword(title, label, needsCurrent = false) {
  return new Promise(resolve => {
    const dialog = $('backupPasswordDialog'),
      form = dialog.querySelector('form');
    $('backupDialogTitle').textContent = title;
    $('backupPasswordLabel').textContent = label;
    $('currentPasswordField').hidden = !needsCurrent;
    $('currentPassword').required = needsCurrent;
    let finished = false;
    const finish = value => {
      if (finished) return;
      finished = true;
      form.removeEventListener('submit', submit);
      dialog.removeEventListener('close', closed);
      form.reset();
      resolve(value);
    };
    const closed = () => finish(null);
    const submit = event => {
      event.preventDefault();
      const value =
        event.submitter?.value === 'ok'
          ? { password: $('backupPassword').value, current: $('currentPassword').value }
          : null;
      finish(value);
      dialog.close();
    };
    form.addEventListener('submit', submit);
    dialog.addEventListener('close', closed);
    dialog.showModal();
  });
}
$('openDataFolder').onclick = () => desktopVault.openFolder().catch(error => toast(errorText(error.message)));

function noteTypeLabel(type) {
  return tr({ query: 'استعلام', task: 'مهمة', other: 'أخرى' }[type] || 'أخرى');
}
