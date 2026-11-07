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
// Local date and time for display. Stored timestamps stay in UTC.
function whenText(iso, dateOnly = false) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(locale(), dateOnly ? { dateStyle: 'medium' } : { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}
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
  restoreDraft();
}
// Brings back text the auto-lock saved, then removes it from the notebook.
async function restoreDraft() {
  const draft = db.formDraft;
  if (!draft) return;
  await commit(() => {
    db.formDraft = null;
  });
  openEntry(draft.id || null, draft.kind, draft);
  toast('رجعنا لك التعديلات اللي ماكانتش محفوظة قبل القفل.');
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
      if (e.endDate && date > e.endDate) continue;
      result.push({ ...e, date, isPaid: !!e.paid[date] });
    }
  }
  return result.sort((a, b) => a.date.localeCompare(b.date));
}
// Every unpaid installment before today, across all months and not just the selected one.
function overdueOccurrences() {
  const today = localDate(),
    rows = [];
  const earliest = db.expenses.reduce((first, e) => (e.due < first ? e.due : first), today);
  let [year, month] = earliest.split('-').map(Number);
  for (let guard = 0; guard < 600; guard++) {
    const key = `${year}-${String(month).padStart(2, '0')}`;
    if (key > today.slice(0, 7)) break;
    rows.push(...occurrences(db.expenses, 'month', key).filter(o => !o.isPaid && o.date < today));
    if (++month === 13) {
      month = 1;
      year++;
    }
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}
const isTask = e => e.kind === 'note' && e.noteType === 'task';
const dueTime = e => (e.date ? new Date(e.date.length > 10 ? e.date : e.date + 'T23:59').getTime() : Infinity);
const taskOverdue = e => isTask(e) && !e.done && dueTime(e) < Date.now();
const byTaskUrgency = (a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0) || dueTime(a) - dueTime(b);
const MEETING_GRACE_MS = 30 * 60000;
// The next time a meeting happens, or null if it has finished.
function nextMeeting(e) {
  if (['COMPLETED', 'CANCELLED'].includes(e.meetingStatus) || !e.meetingTime) return null;
  const [hour, minute] = e.meetingTime.split(':').map(Number),
    limit = Date.now() - MEETING_GRACE_MS;
  if (e.meetingFrequency === 'DAILY') {
    const at = new Date();
    at.setHours(hour, minute, 0, 0);
    if (at.getTime() < limit) at.setDate(at.getDate() + 1);
    return at;
  }
  const at = new Date(`${e.meetingDate}T${e.meetingTime}`);
  return at.getTime() >= limit ? at : null;
}
function meetingWhen(at) {
  const day = localDate(at),
    tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const time = new Intl.DateTimeFormat(locale(), { hour: 'numeric', minute: '2-digit' }).format(at);
  if (day === localDate()) return `${tr('النهارده')} ${time}`;
  if (day === localDate(tomorrow)) return `${tr('بكرة')} ${time}`;
  return `${new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short' }).format(at)} ${time}`;
}
function meetingLine(e) {
  const at = nextMeeting(e);
  if (at) return meetingWhen(at) + (e.meetingFrequency === 'DAILY' ? ` · ${tr('يوميًا')}` : '');
  if (e.meetingStatus === 'CANCELLED') return tr('ملغي');
  if (e.meetingStatus === 'COMPLETED') return tr('انتهى');
  return e.meetingTime ? tr('فات موعده') : tr('بدون موعد');
}
const SQL_WORDS =
  /\b(select|from|where|join|left|right|inner|outer|on|group|order|by|having|limit|offset|insert|into|values|update|set|delete|create|table|and|or|not|in|as|distinct|union|with|case|when|then|else|end|null|is|like|between|desc|asc)\b/gi;
// Runs on already-escaped text, so it can only add these highlight tags.
const highlightSql = escaped => escaped.replace(SQL_WORDS, '<b class="sql-word">$1</b>');
let listLimit = 60;
function render() {
  const expense = view === 'expenses';
  document
    .querySelectorAll('[data-view]')
    .forEach(b => b.classList.toggle('active', b.dataset.view === view));
  const name = sections.find(s => s[0] === view)[2];
  $('crumb').textContent = name;
  $('pageTitle').innerHTML =
    view === 'all' ? 'يومك النهارده<span>.</span>' : esc(name) + '<span>.</span>';
  $('subtitle').textContent = expense
    ? 'تابع اللي دفعته واللي عليك، شهر بشهر وعلى مدار السنة.'
    : view === 'all'
      ? 'اللي محتاج انتباهك دلوقتي.'
      : view === 'task'
        ? 'ابدأ بالمتأخر، وبعدها اللي عليه الدور.'
        : 'احفظ التفاصيل هنا، وارجع لها وقت ما تحتاج.';
  $('envFilter').hidden = expense;
  $('noteTypeFilter').hidden = view !== 'note';
  $('noteFolderFilter').hidden = view !== 'note';
  $('taskFilter').hidden = view !== 'task';
  const chosenFolder = db.noteFolders.some(f => f.id === $('noteFolderFilter').value)
    ? $('noteFolderFilter').value
    : '';
  $('noteFolderFilter').innerHTML =
    `<option value="">${tr('كل الفولدرات')}</option>` +
    db.noteFolders.map(f => `<option value="${esc(f.id)}">${esc(f.title)}</option>`).join('');
  $('noteFolderFilter').value = chosenFolder;
  $('noteFolderNew').hidden = view !== 'note';
  $('noteFolderRename').hidden = $('noteFolderDelete').hidden = view !== 'note' || !chosenFolder;
  ['expensePeriod', 'month', 'expenseStatus'].forEach(id => ($(id).hidden = !expense));
  $('add').textContent = expense ? '＋ إضافة مصروف' : '＋ إضافة جديدة';
  $('listTitle').textContent = expense ? 'التزامات الفترة' : view === 'all' ? 'آخر الإضافات' : 'المحفوظات';
  if (expense) {
    const overdue = overdueOccurrences();
    const list = occurrences(db.expenses, $('expensePeriod').value, $('month').value);
    $('stats').innerHTML =
      stat('إجمالي المستحق', totals(list), 'المبالغ منفصلة حسب العملة', '◷') +
      stat('تم دفعه', totals(list.filter(o => o.isPaid)), 'أقساط مسجلة كمدفوعة', '✓') +
      stat('متبقي للدفع', totals(list.filter(o => !o.isPaid)), 'التزامات الفترة المختارة', '↗') +
      stat(
        'متأخر',
        totals(overdue),
        'كل الأقساط المتأخرة، من أي شهر',
        '!'
      );
    const filtered = list.filter(
      o =>
        VaultFeatures.expenseMatches(o, $('search').value) &&
        ($('expenseStatus').value === 'all' || o.isPaid === ($('expenseStatus').value === 'paid'))
    );
    const showUnpaid = $('expenseStatus').value !== 'paid';
    const older = overdue.filter(
      o =>
        showUnpaid &&
        VaultFeatures.expenseMatches(o, $('search').value) &&
        !filtered.some(row => row.id === o.id && row.date === o.date)
    );
    const today = localDate();
    const rows = [...older, ...filtered].sort(
      (a, b) =>
        (!a.isPaid && a.date < today ? 0 : 1) - (!b.isPaid && b.date < today ? 0 : 1) ||
        a.date.localeCompare(b.date)
    );
    const notice = overdue.length
      ? `<div class="overdue-bar"><span>${tr('عليك')} ${fmt(overdue.length)} ${tr('قسط متأخر')}</span><button data-action="payAllOverdue">${tr('تسجيل الكل كمدفوع')}</button></div>`
      : '';
    $('list').innerHTML = notice + rows.map(expenseCard).join('');
    $('count').textContent = fmt(rows.length) + ' قسط';
  } else {
    $('stats').innerHTML = '';
    const q = $('search').value.toLowerCase(),
      env = $('envFilter').value;
    const taskView = $('taskFilter').value;
    const inView = e =>
      view === 'all' ||
      (view === 'favorite' && e.favorite) ||
      (view === 'task' ? isTask(e) : e.kind === view);
    const list = db.entries
      .filter(
        e =>
          inView(e) &&
          (view !== 'note' || !$('noteTypeFilter').value || e.noteType === $('noteTypeFilter').value) &&
          (view !== 'note' || !chosenFolder || e.folderId === chosenFolder) &&
          (view !== 'task' ||
            taskView === 'all' ||
            (taskView === 'open' && !e.done) ||
            (taskView === 'overdue' && taskOverdue(e)) ||
            (taskView === 'done' && e.done)) &&
          (!env || e.environment === env) &&
          (e.title + ' ' + e.body + ' ' + e.environment + ' ' + e.url + ' ' + e.username)
            .toLowerCase()
            .includes(q)
      )
      .sort((a, b) => {
        if (view === 'task') return byTaskUrgency(a, b);
        if (view === 'meeting') {
          const at = e => nextMeeting(e)?.getTime() ?? Infinity;
          return at(a) - at(b) || b.updated.localeCompare(a.updated);
        }
        return b.updated.localeCompare(a.updated);
      });
    const limit = view === 'all' && !q ? 12 : listLimit;
    const more =
      list.length > limit
        ? `<button class="show-more" data-action="more">${tr('عرض المزيد')}</button>`
        : '';
    $('list').innerHTML = list.slice(0, limit).map(entryCard).join('') + (view === 'all' ? '' : more);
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
    url = safeURL(e.url),
    query = e.kind === 'note' && e.noteType === 'query',
    task = isTask(e),
    late = taskOverdue(e),
    folder = e.kind === 'note' && db.noteFolders.find(f => f.id === e.folderId),
    id = esc(e.id);
  const privateText = e.kind === 'credential' || e.imported;
  const preview =
    e.kind === 'credential' && e.username && !e.imported
      ? `<div class="preview" data-user-content dir="ltr">${esc(e.username)}</div>`
      : privateText
        ? `<div class="preview" data-user-content>${esc(tr('محتوى خاص — افتح العنصر لعرضه'))}</div>`
        : query
          ? `<pre class="preview code" data-user-content dir="ltr">${highlightSql(esc(e.body.slice(0, 400)))}</pre>`
          : e.kind === 'meeting'
            ? e.body
              ? `<div class="preview" data-user-content dir="auto">${esc(e.body.slice(0, 220))}</div>`
              : ''
            : `<div class="preview" data-user-content dir="auto">${esc(e.body.slice(0, 220) || e.url || tr('بدون تفاصيل إضافية'))}</div>`;
  return `<article class="card ${task && e.done ? 'done' : ''}"><div class="card-top"><span class="badge green">${type[1]} <span>${e.kind === 'note' ? noteTypeLabel(e.noteType) : type[2]}</span></span>${late ? `<span class="badge red">${tr('متأخرة')}</span>` : ''}${folder ? `<span class="badge" data-user-content dir="auto">${esc(folder.title)}</span>` : ''}${e.environment ? `<span class="badge">${esc(e.environment)}</span>` : ''}<button class="star" data-action="favorite" data-id="${id}" aria-label="${tr('تثبيت في المفضلة')}" aria-pressed="${!!e.favorite}">${e.favorite ? '★' : '☆'}</button></div><h3 data-user-content dir="auto">${esc(e.title)}</h3>${preview}${e.kind === 'meeting' ? `<p class="help">◷ ${esc(meetingLine(e))}</p>` : e.date ? `<p class="help">◷ ${esc(e.date.replace('T', ' · '))}</p>` : ''}<div class="card-bottom"><span>${esc(whenText(e.updated, true))}</span><div class="card-actions">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${e.kind === 'meeting' ? tr('انضم') : tr('فتح')} ↗</a>` : ''}${task ? `<button data-action="done" data-id="${id}">${e.done ? 'إعادة فتح' : '✓ تم'}</button>` : ''}${query ? `<button data-copy-text="${id}">${tr('نسخ')}</button><button data-history="${id}">${tr('السجل')}</button>` : ''}${e.kind === 'credential' && e.username ? `<button data-copy-user="${id}">${tr('نسخ المستخدم')}</button>` : ''}${e.kind === 'credential' && e.secret ? `<button data-copy="${id}">نسخ كلمة المرور</button>` : ''}<button data-action="edit" data-id="${id}">عرض / تعديل</button><button class="danger" data-action="delete" data-id="${id}" aria-label="حذف">×</button></div></div></article>`;
}
function expenseCard(e) {
  return `<article class="card"><div class="card-top"><span class="badge">${esc(e.category)}</span><span class="badge ${e.isPaid ? 'green' : 'red'}">${e.isPaid ? '✓ مدفوع' : e.date < localDate() ? 'متأخر' : 'مطلوب'}</span></div><h3 data-user-content dir="auto">${esc(e.title)}</h3><div class="amount">${fmtAmount(e.amount)} <small>${esc(e.currency)}</small></div><p class="help">${esc(e.date)} · <span>${{ once: 'مرة واحدة', monthly: 'شهري', yearly: 'سنوي' }[e.repeat]}</span>${e.endDate ? ` · <span>${tr('ينتهي')} ${esc(e.endDate)}</span>` : ''}</p><div class="preview" data-user-content dir="auto">${esc(e.note)}</div><div class="card-bottom"><div class="card-actions"><button data-action="pay" data-id="${esc(e.id)}" data-date="${e.date}">${e.isPaid ? 'إلغاء الدفع' : '✓ تسجيل الدفع'}</button>${e.repeat !== 'once' && !e.endDate ? `<button data-action="stopExpense" data-id="${esc(e.id)}">${tr('إيقاف التكرار')}</button>` : ''}<button data-action="editExpense" data-id="${esc(e.id)}">تعديل</button><button class="danger" data-action="deleteExpense" data-id="${esc(e.id)}">حذف</button></div></div></article>`;
}
['search', 'envFilter', 'noteTypeFilter', 'noteFolderFilter', 'taskFilter', 'expensePeriod', 'month', 'expenseStatus'].forEach(id =>
  $(id).addEventListener('input', render)
);
function fields() {
  const kind = $('kind').value;
  $('usernameField').hidden = $('secretField').hidden = kind !== 'credential';
  $('urlField').hidden = ['task', 'query', 'note'].includes(kind);
  // A hidden field must never block saving or be saved by accident.
  $('url').disabled = $('urlField').hidden;
  $('username').disabled = $('secret').disabled = kind !== 'credential';
  $('body').classList.toggle('code', kind === 'note' && $('noteType').value === 'query');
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
  $('favorite').checked = e?.favorite || (!e && view === 'favorite');
  $('noteType').value = e?.noteType || (view === 'task' ? 'task' : 'other');
  $('meetingFrequency').value = e?.meetingFrequency || 'ONCE';
  $('meetingTime').value = e?.meetingTime || (e?.date || '').slice(11, 16);
  $('meetingStatus').value = e?.meetingStatus || 'PROCESSING';
  populateNoteFolders(e?.folderId || '');
  $('editorTitle').textContent = e ? 'عرض وتعديل' : 'إضافة جديدة';
  fields();
  $('editor').showModal();
  $('editor').dataset.snapshot = draftText();
}
const draftFields = ['title', 'body', 'url', 'username', 'date', 'kind', 'noteType', 'environment', 'noteFolder'];
const draftText = () => JSON.stringify(draftFields.map(f => $(f).value).concat($('secret').value));
// Unsaved editor text, kept inside the encrypted notebook when the app locks itself.
function unsavedDraft() {
  if (!$('editor').open || $('editor').dataset.snapshot === draftText()) return null;
  const id = $('entryId').value;
  if (credentialTokens[id]) return null;
  const old = db.entries.find(e => e.id === id);
  return {
    ...old,
    id: id || undefined,
    title: $('title').value,
    body: $('body').value,
    url: $('url').value,
    username: $('username').value,
    secret: $('secret').value,
    date: $('date').value,
    kind: $('kind').value,
    noteType: $('noteType').value,
    environment: $('environment').value,
    folderId: $('noteFolder').value,
    favorite: $('favorite').checked
  };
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
  $('endDate').value = e?.endDate || '';
  $('expenseEditor').showModal();
}
$('add').onclick = () => (view === 'expenses' ? openExpense() : openEntry());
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
    for (const f of ['title', 'body', 'url', 'username', 'secret', 'date'])
      entry[f] = $(f).disabled ? '' : $(f).value;
    if (old?.secret && !entry.secret && entry.kind !== 'credential') {
      if (!confirm(tr('تغيير القسم هيمسح كلمة المرور المحفوظة. متابعة؟'))) return;
    }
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
    endDate: $('endDate').value,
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
  if (action === 'more') {
    listLimit += 60;
    return render();
  }
  if (action === 'delete' && db.entries.find(e => e.id === id)?.lockedProduction)
    return deleteProduction(id);
  b.disabled = true;
  try {
    if (action === 'favorite')
      await commit(() => {
        const e = db.entries.find(e => e.id === id);
        e.favorite = !e.favorite;
      });
    if (action === 'stopExpense' && confirm(tr('إيقاف التكرار من النهارده؟ سجل الدفع هيفضل زي ما هو.')))
      await commit(() => {
        db.expenses.find(e => e.id === id).endDate = localDate();
      });
    if (action === 'payAllOverdue' && confirm(tr('تسجيل كل الأقساط المتأخرة كمدفوعة؟'))) {
      const rows = overdueOccurrences();
      await commit(() => {
        for (const o of rows) db.expenses.find(e => e.id === o.id).paid[o.date] = new Date().toISOString();
      });
    }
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
    try {
      JSON.parse(text);
    } catch {
      throw Error('corrupt');
    }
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
