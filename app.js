'use strict';
const $ = id => document.getElementById(id),
  STORAGE = 'daftar.v1';
const vaultStorage = window.desktopVault || {
  read: async () => localStorage.getItem(STORAGE),
  write: async text => localStorage.setItem(STORAGE, text)
};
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
  key = null,
  salt = null,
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
const b64 = bytes => btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const toast = message => {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => ($('toast').hidden = true), 4000);
};
async function derive(password, s) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
    'deriveKey'
  ]);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: s, iterations: 310000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}
async function encrypt(snapshot, k, s) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    k,
    new TextEncoder().encode(snapshot)
  );
  return { version: 1, salt: b64(s), iv: b64(iv), data: b64(new Uint8Array(encrypted)) };
}
function validateEnvelope(e) {
  if (
    e?.version !== 1 ||
    typeof e.data !== 'string' ||
    unb64(e.salt).length !== 16 ||
    unb64(e.iv).length !== 12
  )
    throw Error('invalid');
}
function validateData(d) {
  if (!d || !Array.isArray(d.entries) || !Array.isArray(d.expenses)) throw Error('invalid');
  for (const e of d.entries)
    if (
      typeof e.id !== 'string' ||
      typeof e.title !== 'string' ||
      (!types.some(t => t[0] === e.kind) && !['social', 'query', 'task'].includes(e.kind)) ||
      typeof e.body !== 'string'
    )
      throw Error('invalid');
  for (const e of d.expenses)
    if (
      typeof e.id !== 'string' ||
      typeof e.title !== 'string' ||
      !Number.isFinite(e.amount) ||
      e.amount <= 0 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(e.due) ||
      !['once', 'monthly', 'yearly'].includes(e.repeat) ||
      !e.paid ||
      typeof e.paid !== 'object'
    )
      throw Error('invalid');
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
  const snapshot = JSON.stringify(db),
    k = key,
    s = salt;
  saving++;
  $('saveStatus').textContent = 'جارٍ الحفظ…';
  const task = writeQueue.then(async () => {
    const envelope = await encrypt(snapshot, k, s);
    const result = await vaultStorage.write(JSON.stringify(envelope), credentialTokens);
    if (result && db && key === k) {
      if (result.data) db = result.data;
      else {
        db.audit = result.audit;
        db.queryVersions = result.queryVersions;
      }
    }
  });
  writeQueue = task.catch(() => {});
  return task
    .then(
      () => {
        $('saveStatus').textContent = '✓ كل تغييراتك محفوظة ومشفرة محليًا';
      },
      () => {
        $('saveStatus').textContent = 'تعذر الحفظ — صدّر نسخة احتياطية الآن';
        toast('تعذر الحفظ. احتفظ بنسخة احتياطية قبل الإغلاق.');
        throw Error('save failed');
      }
    )
    .finally(() => saving--);
}
window.addEventListener('beforeunload', e => {
  if (saving) {
    e.preventDefault();
    e.returnValue = '';
  }
});
async function initStorage() {
  $('unlockButton').disabled = true;
  try {
    $('gateHint').textContent = (await vaultStorage.read())
      ? 'دفترك في انتظارك. أدخل كلمة المرور للمتابعة.'
      : 'أنشئ كلمة مرور لدفترك الجديد، وابدأ ترتيب يومك.';
    if (window.desktopVault) {
      const info = await desktopVault.info();
      $('dataPath').textContent = info.file;
      $('desktopStorage').hidden = false;
      document.querySelector('.gate-card small').textContent =
        'بياناتك مشفرة في مجلد DaftarData على جهازك. احتفظ بكلمة المرور ونسخة احتياطية.';
      document.querySelector('#dataDialog>p').textContent =
        'الحفظ تلقائي في ملف مشفر على جهازك. استخدم نسخة احتياطية لنقل بياناتك.';
    }
  } catch {
    $('gateError').textContent =
      'تعذر قراءة البيانات المحفوظة. تحقق من صلاحيات مجلد البيانات أو استعد نسخة احتياطية.';
    return;
  } finally {
    $('unlockButton').disabled = false;
  }
}
initStorage();
$('unlockForm').onsubmit = async e => {
  e.preventDefault();
  $('unlockButton').disabled = true;
  $('gateError').textContent = '';
  try {
    if (!crypto.subtle) throw Error('crypto');
    const existing = window.desktopVault
      ? await desktopVault.unlock($('password').value)
      : await vaultStorage.read();
    if (existing) {
      const envelope = JSON.parse(existing);
      validateEnvelope(envelope);
      salt = unb64(envelope.salt);
      key = await derive($('password').value, salt);
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: unb64(envelope.iv) },
        key,
        unb64(envelope.data)
      );
      db = JSON.parse(new TextDecoder().decode(plain));
      validateData(db);
      if (migrateSections(db)) await save();
    } else {
      salt = crypto.getRandomValues(new Uint8Array(16));
      key = await derive($('password').value, salt);
      db = { entries: [], expenses: [] };
      await save();
    }
    VaultFeatures.migrate(db);
    window.applyPrivacyDefault?.(db.settings.defaultPrivacyMode);
    $('password').value = '';
    $('gate').hidden = true;
    $('app').hidden = false;
    render();
    await importWorkspace(true);
  } catch (err) {
    db = null;
    key = null;
    $('gateError').textContent =
      err.message === 'crypto'
        ? 'افتح التطبيق عبر localhost باستخدام ملف التشغيل.'
        : 'تعذر فتح الدفتر. تأكد من كلمة المرور وإتاحة التخزين في المتصفح.';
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
  return `<article class="card ${e.kind === 'note' && e.noteType === 'task' && e.done ? 'done' : ''}"><div class="card-top"><span class="badge green">${type[1]} <span>${e.kind === 'note' ? noteTypeLabel(e.noteType) : type[2]}</span></span><span class="badge">${esc(e.environment)}</span></div><h3 data-user-content dir="auto">${e.favorite ? '☆ ' : ''}${esc(e.title)}</h3><div class="preview" data-user-content ${e.kind === 'note' && e.noteType === 'query' ? 'dir="auto"' : ''}>${e.kind === 'credential' || e.imported ? esc(tr('محتوى خاص — افتح العنصر لعرضه')) : esc(e.body.slice(0, 220) || e.url || tr('بدون تفاصيل إضافية'))}</div>${e.kind === 'meeting' ? `<p class="help">${esc(e.meetingStatus || 'PROCESSING')} | ${esc(e.meetingFrequency === 'DAILY' ? 'Daily | ' + e.meetingTime : '')}</p>` : ''}${e.date ? `<p class="help">◷ ${esc(e.date.replace('T', ' · '))}</p>` : ''}<div class="card-bottom"><span>${esc(e.updated.slice(0, 10))}</span><div class="card-actions">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">فتح ↗</a>` : ''}${e.kind === 'note' && e.noteType === 'task' ? `<button data-action="done" data-id="${esc(e.id)}">${e.done ? 'إعادة فتح' : '✓ تم'}</button>` : ''}${e.kind === 'note' && e.noteType === 'query' ? `<button data-history="${esc(e.id)}">History</button>` : ''}<button data-action="edit" data-id="${esc(e.id)}">عرض / تعديل</button><button class="danger" data-action="delete" data-id="${esc(e.id)}" aria-label="حذف">×</button></div></div></article>`;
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
$('editor').addEventListener('close', () => $('entryForm').reset());
let commitQueue = Promise.resolve();
function commit(change, dialog) {
  const task = commitQueue.then(async () => {
    const previous = structuredClone(db);
    commit.lastError = '';
    try {
      change();
      migrateSections(db);
      VaultFeatures.validate(db);
      VaultFeatures.track(previous, db, () => crypto.randomUUID(), new Date().toISOString());
      await save();
      if (dialog) $(dialog).close();
      render();
      return true;
    } catch (error) {
      db = previous;
      commit.lastError = error.message;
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
$('settings').onclick = () => $('dataDialog').showModal();
$('export').onclick = async () => {
  try {
    await writeQueue;
    let envelope;
    if (window.desktopVault) {
      const password = await backupPassword();
      if (password === null) return;
      envelope = JSON.parse(await desktopVault.export(password));
    } else envelope = await encrypt(JSON.stringify(db), key, salt);
    const url = URL.createObjectURL(new Blob([JSON.stringify(envelope)], { type: 'application/json' })),
      a = document.createElement('a');
    a.href = url;
    a.download = `daftar-backup-${localDate()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('تم تجهيز النسخة المشفرة للتنزيل');
  } catch {
    toast('تعذر تصدير النسخة');
  }
};
async function restore(event) {
  const file = event.target.files[0];
  if (!file) return;
  try {
    const text = await file.text(),
      envelope = JSON.parse(text);
    validateEnvelope(envelope);
    const password = await backupPassword();
    if (password === null) return;
    const k = await derive(password, unb64(envelope.salt));
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: unb64(envelope.iv) },
      k,
      unb64(envelope.data)
    );
    validateData(JSON.parse(new TextDecoder().decode(plain)));
    if (!confirm(tr('تم التحقق من النسخة. استبدال الدفتر الحالي بها؟ تأكد من حفظ نسخة من بياناتك الحالية.')))
      return;
    await writeQueue;
    if (window.desktopVault) await desktopVault.restore(text, password);
    else await vaultStorage.write(text);
    location.reload();
  } catch {
    toast('تعذر الاستعادة: تحقق من الملف وكلمة المرور ومساحة التخزين.');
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
  if (saving) {
    toast('انتظر اكتمال الحفظ');
    return;
  }
  db = null;
  key = null;
  salt = null;
  location.reload();
};
function importKind(name) {
  if (/^(accounts|credentials|keys)\.txt$/i.test(name)) return 'credential';
  if (/query|\.sql$/i.test(name)) return 'query';
  if (/zoom|meeting/i.test(name)) return 'meeting';
  return 'note';
}
async function importWorkspace(automatic = false) {
  const token = document.querySelector('meta[name="workspace-import-token"]')?.content;
  if (!token && !window.desktopVault) {
    $('workspaceImportHint').textContent =
      'افتح التطبيق من Start.bat لاستيراد ملفات المجلد تلقائيًا، أو اختر الملفات يدويًا أدناه.';
    if (!automatic) toast($('workspaceImportHint').textContent);
    return;
  }
  $('importWorkspace').disabled = true;
  try {
    let files;
    if (window.desktopVault) {
      files = await desktopVault.workspaceFiles();
    } else {
      const response = await fetch('/api/workspace-files', {
        headers: { 'X-Daftar-Import': token },
        cache: 'no-store'
      });
      if (!response.ok) throw Error('import');
      files = await response.json();
    }
    if (!files.length) {
      if (!automatic) toast('اختر ملفاتك من زر استيراد ملفات Notepad، أو استعد نسخة احتياطية.');
      return;
    }
    if (
      !Array.isArray(files) ||
      files.some(
        f =>
          typeof f.sourceId !== 'string' ||
          typeof f.body !== 'string' ||
          typeof f.title !== 'string' ||
          (!types.some(t => t[0] === f.kind) && !['query', 'task'].includes(f.kind))
      )
    )
      throw Error('invalid');
    const known = new Set(db.importedSources || []);
    db.entries.forEach(e => {
      if (e.sourceId) known.add(e.sourceId);
    });
    const fresh = files.filter(f => !known.has(f.sourceId));
    if (!fresh.length) {
      if (!automatic) toast('ملفات المجلد موجودة بالفعل في الدفتر.');
      return;
    }
    const entries = fresh.map(f => ({
      ...f,
      id: crypto.randomUUID(),
      environment: 'Personal',
      url: '',
      username: '',
      secret: '',
      date: '',
      favorite: false,
      done: false,
      imported: true,
      updated: new Date().toISOString()
    }));
    if (
      await commit(() => {
        db.entries.push(...entries);
        db.importedSources = [...new Set([...known, ...fresh.map(f => f.sourceId)])];
      })
    )
      toast('تم استيراد ملفات المجلد وحفظها مشفرة.');
  } catch {
    toast('تعذر استيراد ملفات المجلد. يمكنك المحاولة من إدارة البيانات.');
  } finally {
    $('importWorkspace').disabled = false;
  }
}
$('importWorkspace').onclick = () => importWorkspace();

function backupPassword() {
  return new Promise(resolve => {
    const dialog = $('backupPasswordDialog'),
      form = dialog.querySelector('form');
    $('backupPassword').value = '';
    dialog.returnValue = 'cancel';
    let finished = false;
    const finish = value => {
      if (finished) return;
      finished = true;
      form.removeEventListener('submit', submit);
      dialog.removeEventListener('close', closed);
      $('backupPassword').value = '';
      resolve(value);
    };
    const closed = () => finish(null);
    const submit = event => {
      event.preventDefault();
      const value = event.submitter?.value === 'ok' ? $('backupPassword').value : null;
      finish(value);
      dialog.close();
    };
    form.addEventListener('submit', submit);
    dialog.addEventListener('close', closed);
    dialog.showModal();
  });
}
$('openDataFolder').onclick = () => desktopVault.openFolder();

function noteTypeLabel(type) {
  return tr({ query: 'استعلام', task: 'مهمة', other: 'أخرى' }[type] || 'أخرى');
}
