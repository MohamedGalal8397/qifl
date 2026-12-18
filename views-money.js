'use strict';
// Money: bills and obligations, what was spent, and the reports.

const REPEATS = { once: () => t('مرة واحدة', 'Once'), monthly: () => t('شهري', 'Monthly'), yearly: () => t('سنوي', 'Yearly') };
const categoriesOf = () => [...new Set([...S.db.expenses, ...S.db.transactions].map(e => e.category).filter(Boolean))].sort();
const DEFAULT_CATEGORIES = () => [t('منزل وفواتير', 'Home and bills'), t('اشتراكات', 'Subscriptions'), t('أكل', 'Food'), t('مواصلات', 'Transport'), t('أقساط', 'Instalments'), t('صحة', 'Health')];

function stat(label, value, hint = '', cls = '') {
  return `<div class="stat ${cls}"><small>${esc(label)}</small><strong>${value}</strong>${hint ? `<em>${esc(hint)}</em>` : ''}</div>`;
}

// ---- Bills and obligations ----

function billRow(o) {
  const today = M.localDate();
  const late = !o.isPaid && o.date < today;
  const state = o.isPaid ? `<span class="badge ok">${t('اتدفع', 'Paid')}</span>` : late ? `<span class="badge bad">${t('متأخر', 'Late')}</span>` : '';
  return `<div class="item ${o.isPaid ? 'done' : ''} ${S.params.focus === o.id ? 'highlight' : ''}">
    <span class="tile ${late ? 'c-pink' : o.isPaid ? 'c-teal' : 'c-amber'}">${icon('bill')}</span>
    <div class="grow"><b data-user-content dir="auto">${esc(o.title)}</b><div class="sub"><span>${esc(fmtDate(o.date))} · ${esc(whenDue(o.date))}</span>${o.category ? `<span class="badge">${esc(o.category)}</span>` : ''}<span class="badge">${esc(REPEATS[o.repeat]())}</span>${o.masarReminder ? `<span class="badge masar">${icon('bell')}${t('في مسار', 'In Masar')}</span>` : ''}${state}</div></div>
    <span class="amount">${M.amount(o.amount)} <small>${esc(o.currency)}</small></span>
    <div class="actions"><button class="btn small ${o.isPaid ? '' : 'primary'}" data-act="pay" data-id="${esc(o.id)}" data-date="${o.date}">${o.isPaid ? t('رجّعه', 'Undo') : icon('check') + t('دفعت', 'Paid')}</button>
    <button class="icon-btn" data-act="billMenu" data-id="${esc(o.id)}">${icon('more')}</button></div></div>`;
}

Views.bills = {
  icon: 'bill',
  color: 'c-amber',
  title: () => t('الفواتير والالتزامات', 'Bills and obligations'),
  sub: () => t('اللي عليك كل شهر وكل سنة', 'What you owe each month and year'),
  count: () => M.overdue(S.db.expenses).length,
  countBad: true,
  actions: () => `<button class="btn primary small" data-act="newBill">${icon('plus')}${t('التزام جديد', 'New obligation')}</button>`,
  toolbar: p => {
    p.month ||= M.monthKey();
    p.period ||= 'month';
    return `<div class="toolbar"><input class="field search" type="search" data-filter="q" value="${esc(p.q || '')}" placeholder="${t('دوّر', 'Search')}">
      <select class="field" data-filter="period"><option value="month" ${p.period === 'month' ? 'selected' : ''}>${t('الشهر', 'Month')}</option><option value="year" ${p.period === 'year' ? 'selected' : ''}>${t('السنة كلها', 'Whole year')}</option></select>
      <input class="field" type="month" data-filter="month" value="${esc(p.month)}">
      <div class="chips">${[
        ['', t('الكل', 'All')],
        ['unpaid', t('لسه', 'Unpaid')],
        ['paid', t('اتدفع', 'Paid')]
      ]
        .map(([v, l]) => `<button class="chip" data-filter-chip="status" data-value="${v}" aria-pressed="${(p.status || '') === v}">${l}</button>`)
        .join('')}</div></div>`;
  },
  list: p => {
    const list = M.occurrences(S.db.expenses, p.period || 'month', p.month || M.monthKey());
    const overdue = M.overdue(S.db.expenses);
    const stats = `<div class="stats">${stat(t('المطلوب', 'Due'), money(M.sum(list), true))}${stat(t('اتدفع', 'Paid'), money(M.sum(list.filter(o => o.isPaid)), true), '', 'ok')}${stat(
      t('فاضل', 'Left'),
      money(M.sum(list.filter(o => !o.isPaid)), true)
    )}${stat(t('متأخر', 'Late'), money(M.sum(overdue), true), t('من أي شهر', 'from any month'), overdue.length ? 'bad' : '')}</div>`;
    const bar = overdue.length
      ? `<div class="notice warn">${icon('alert')}<div class="grow"><b>${t(`عليك ${num(overdue.length)} قسط متأخر`, `${num(overdue.length)} late payments`)}</b></div><button class="btn small" data-act="payAllLate">${t('سجّلهم كلهم مدفوعين', 'Mark them all paid')}</button></div>`
      : '';
    const q = p.q || '';
    const showUnpaid = p.status !== 'paid';
    const inPeriod = list.filter(o => M.matches(o, q) && (!p.status || o.isPaid === (p.status === 'paid')));
    const older = overdue.filter(o => showUnpaid && M.matches(o, q) && !inPeriod.some(r => r.id === o.id && r.date === o.date));
    const today = M.localDate();
    const rows = [...older, ...inPeriod].sort((a, b) => (!a.isPaid && a.date < today ? 0 : 1) - (!b.isPaid && b.date < today ? 0 : 1) || a.date.localeCompare(b.date));
    return stats + bar + (rows.length ? `<div class="items">${rows.map(billRow).join('')}</div>` : quiet(S.db.expenses.length ? t('مفيش حاجة في الفترة دي.', 'Nothing in this period.') : t('ضيف الإيجار والفواتير والاشتراكات عشان تعرف اللي عليك.', 'Add rent, bills and subscriptions to see what you owe.')));
  }
};

Act.pay = ({ id, date }) =>
  commit(db => {
    const e = db.expenses.find(x => x.id === id);
    if (e.paid[date]) delete e.paid[date];
    else e.paid[date] = new Date().toISOString();
  });

Act.payAllLate = async () => {
  const rows = M.overdue(S.db.expenses);
  if (!(await confirmBox(t(`تسجّل ${num(rows.length)} قسط متأخر مدفوعين؟`, `Mark ${num(rows.length)} late payments as paid?`)))) return;
  commit(db => {
    for (const o of rows) db.expenses.find(e => e.id === o.id).paid[o.date] = new Date().toISOString();
  });
};

Act.billMenu = ({ id }, button) => {
  const e = S.db.expenses.find(x => x.id === id);
  const m = masarSettings();
  openMenu(button, [
    { icon: 'edit', label: t('عدّل', 'Edit'), run: () => openBill(id) },
    e.repeat !== 'once' && !e.endDate && { icon: 'close', label: t('وقّف التكرار من النهارده', 'Stop repeating from today'), run: () => stopBill(id) },
    m.enabled && e.repeat !== 'once' && { icon: 'bell', label: e.masarReminder ? t('ذكّرني في مسار تاني', 'Remind me in Masar again') : t('ذكّرني في مسار', 'Remind me in Masar'), run: () => remindInMasar(e) },
    { icon: 'link', label: t('انسخ مرجع قفل', 'Copy Qifl reference'), run: () => copyText(`qifl://pay/${id}`, t('المرجع', 'the reference')) },
    '-',
    { icon: 'trash', label: t('امسح', 'Delete'), danger: true, run: () => deleteBill(id) }
  ]);
};

async function stopBill(id) {
  if (!(await confirmBox(t('توقف التكرار من النهارده؟ سجل الدفع هيفضل زي ما هو.', 'Stop repeating from today? The payment record stays.')))) return;
  commit(db => (db.expenses.find(e => e.id === id).endDate = M.localDate()));
}

async function deleteBill(id) {
  if (!(await confirmBox(t('تمسح الالتزام ده وكل أقساطه وسجل دفعه؟', 'Delete this obligation, its instalments and payment record?'), { danger: true, ok: t('امسح', 'Delete') }))) return;
  commit(db => (db.expenses = db.expenses.filter(e => e.id !== id)));
}

/** SB.5: a monthly or yearly reminder in Masar. Only the name and the date go, never the amount. */
async function remindInMasar(e) {
  const m = masarSettings();
  const next = M.upcoming([e], 400)[0];
  if (!next) return toast(t('مفيش قسط جاي للالتزام ده.', 'This obligation has no instalment ahead.'));
  try {
    const made = await desktopVault.masar.reminder(m.port, t(`ادفع ${e.title}`, `Pay ${e.title}`), e.repeat === 'yearly' ? 'year' : 'month', next.date, e.id);
    await commit(db => (db.expenses.find(x => x.id === e.id).masarReminder = { id: made?.id ?? '', at: new Date().toISOString() }));
    toast(t('اتعمل تذكير في مسار. التذكير فيه لينك يفتح الالتزام هنا.', 'Reminder made in Masar, with a link back here.'));
  } catch (error) {
    toast(vaultError(error.message));
  }
}

async function openBill(id) {
  const e = S.db.expenses.find(x => x.id === id) || { due: M.localDate(), repeat: 'monthly', currency: 'EGP' };
  const cats = [...new Set([...categoriesOf(), ...DEFAULT_CATEGORIES()])];
  await modal({
    title: id ? t('عدّل الالتزام', 'Edit obligation') : t('التزام جديد', 'New obligation'),
    guard: true,
    body: `<div class="form-grid">
      <label class="f full">${t('الاسم', 'Name')}<input class="field" name="title" required maxlength="160" value="${esc(e.title || '')}" dir="auto" autofocus></label>
      <label class="f">${t('المبلغ', 'Amount')}<input class="field ltr" name="amount" type="number" min="0.01" step="0.01" required value="${e.amount ?? ''}"></label>
      <label class="f">${t('العملة', 'Currency')}<select class="field" name="currency">${M.CURRENCIES.map(c => `<option ${c === e.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      <label class="f">${t('أول ميعاد', 'First due date')}<input class="field" name="due" type="date" required value="${esc(e.due)}"></label>
      <label class="f">${t('بيتكرر', 'Repeats')}<select class="field" name="repeat">${Object.keys(REPEATS).map(r => `<option value="${r}" ${r === e.repeat ? 'selected' : ''}>${REPEATS[r]()}</option>`).join('')}</select></label>
      <label class="f">${t('الفئة', 'Category')}<input class="field" name="category" list="billCats" value="${esc(e.category || '')}"><datalist id="billCats">${cats.map(c => `<option value="${esc(c)}">`).join('')}</datalist></label>
      <label class="f">${t('ينتهي (اختياري)', 'Ends (optional)')}<input class="field" name="endDate" type="date" value="${esc(e.endDate || '')}"></label>
      <label class="f full">${t('ملاحظة', 'Note')}<textarea class="field" name="note" rows="2" dir="auto">${esc(e.note || '')}</textarea></label></div>`,
    actions: [
      { label: t('إلغاء', 'Cancel'), value: 'cancel' },
      { label: t('احفظ', 'Save'), kind: 'primary', submit: true }
    ],
    submit: async v => {
      const row = { ...e, id: id || crypto.randomUUID(), title: v.title.trim(), amount: Number(v.amount), currency: v.currency, due: v.due, repeat: v.repeat, category: v.category.trim(), endDate: v.endDate, note: v.note, paid: e.paid || {} };
      if (id && Object.keys(row.paid).length && ['amount', 'currency', 'due', 'repeat'].some(f => e[f] !== row[f])) {
        toast(t('عشان سجل الدفع يفضل صح، ضيف التزام جديد بدل ما تغيّر المبلغ أو الميعاد.', 'To keep the payment record right, add a new obligation instead of changing the amount or schedule.'));
        return false;
      }
      if (row.endDate && row.endDate < row.due) {
        toast(t('النهاية لازم تكون بعد أول ميعاد.', 'The end must come after the first due date.'));
        return false;
      }
      return (await commit(db => {
        db.expenses = db.expenses.filter(x => x.id !== row.id);
        db.expenses.push(row);
      })) || false;
    }
  });
}

Act.newBill = () => openBill(null);

// ---- What was spent ----

Views.spending = {
  icon: 'wallet',
  color: 'c-pink',
  title: () => t('المصروفات', 'Spending'),
  sub: () => t('اللي صرفته فعلًا', 'What you actually spent'),
  actions: () => `<button class="btn primary small" data-act="newSpend">${icon('plus')}${t('صرفت', 'I spent')}</button>`,
  toolbar: p => {
    p.month ||= M.monthKey();
    const cats = categoriesOf();
    return `<div class="toolbar"><input class="field search" type="search" data-filter="q" value="${esc(p.q || '')}" placeholder="${t('دوّر', 'Search')}"><input class="field" type="month" data-filter="month" value="${esc(p.month)}">
      <select class="field" data-filter="category"><option value="">${t('كل الفئات', 'All categories')}</option>${cats.map(c => `<option ${p.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>`;
  },
  list: p => {
    const month = p.month || M.monthKey();
    const f = M.finance(S.db, `${month}-01`, M.lastDay(month), M.localDate(), p.category || '');
    const rows = f.actual.filter(e => M.matches(e, p.q)).sort((a, b) => b.expenseDate.localeCompare(a.expenseDate));
    const stats = `<div class="stats">${stat(t('صرفت', 'Spent'), money(f.spent, true))}${stat(t('الالتزامات اللي اتدفعت', 'Obligations paid'), money(f.paid, true), t('مش محسوبة في اللي صرفته', 'not counted in spending'))}${stat(
      t('عدد المصروفات', 'Expenses'),
      num(rows.length)
    )}</div>`;
    if (!rows.length) return stats + quiet(t('مفيش مصروفات مسجلة في الشهر ده.', 'No spending recorded this month.'));
    return (
      stats +
      `<div class="items">${rows
        .map(
          e => `<div class="item clickable" data-act="editSpend" data-id="${esc(e.id)}"><span class="tile ${colorOf(e.category)}">${icon('wallet')}</span><div class="grow"><b data-user-content dir="auto">${esc(e.title)}</b><div class="sub"><span>${esc(fmtDate(e.expenseDate))}</span>${e.category ? `<span class="badge">${esc(e.category)}</span>` : ''}${e.notes ? `<span data-user-content>${esc(e.notes.slice(0, 60))}</span>` : ''}</div></div><span class="amount">${M.amount(e.amount)} <small>${esc(e.currency)}</small></span></div>`
        )
        .join('')}</div>`
    );
  }
};

async function openSpend(id) {
  const e = S.db.transactions.find(x => x.id === id) || { expenseDate: M.localDate(), currency: 'EGP' };
  const cats = [...new Set([...categoriesOf(), ...DEFAULT_CATEGORIES()])];
  const result = await modal({
    title: id ? t('عدّل المصروف', 'Edit expense') : t('صرفت', 'I spent'),
    guard: true,
    body: `<div class="form-grid">
      <label class="f full">${t('على إيه', 'On what')}<input class="field" name="title" required maxlength="160" value="${esc(e.title || '')}" dir="auto" autofocus></label>
      <label class="f">${t('المبلغ', 'Amount')}<input class="field ltr" name="amount" type="number" min="0.01" step="0.01" required value="${e.amount ?? ''}"></label>
      <label class="f">${t('العملة', 'Currency')}<select class="field" name="currency">${M.CURRENCIES.map(c => `<option ${c === e.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      <label class="f">${t('التاريخ', 'Date')}<input class="field" name="expenseDate" type="date" required value="${esc(e.expenseDate)}"></label>
      <label class="f">${t('الفئة', 'Category')}<input class="field" name="category" list="spendCats" value="${esc(e.category || '')}"><datalist id="spendCats">${cats.map(c => `<option value="${esc(c)}">`).join('')}</datalist></label>
      <label class="f full">${t('ملاحظة', 'Note')}<textarea class="field" name="notes" rows="2" dir="auto">${esc(e.notes || '')}</textarea></label></div>`,
    actions: [
      id && { label: t('امسح', 'Delete'), value: 'delete', kind: 'danger', start: true },
      { label: t('إلغاء', 'Cancel'), value: 'cancel' },
      { label: t('احفظ', 'Save'), kind: 'primary', submit: true }
    ].filter(Boolean),
    submit: async v => {
      const row = { ...e, id: id || crypto.randomUUID(), title: v.title.trim(), amount: Number(v.amount), currency: v.currency, expenseDate: v.expenseDate, category: v.category.trim(), notes: v.notes };
      return (await commit(db => {
        db.transactions = db.transactions.filter(x => x.id !== row.id);
        db.transactions.push(row);
      })) || false;
    }
  });
  if (result === 'delete' && (await confirmBox(t('تمسح المصروف ده؟', 'Delete this expense?'), { danger: true, ok: t('امسح', 'Delete') })))
    commit(db => (db.transactions = db.transactions.filter(x => x.id !== id)));
}

Act.newSpend = () => openSpend(null);
Act.editSpend = ({ id }) => openSpend(id);

// ---- Reports ----

function bars(values) {
  const rows = Object.entries(values).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  if (!rows.length) return quiet(t('مفيش أرقام.', 'No figures.'));
  const max = rows[0][1];
  return rows
    .map(([label, n]) => `<div class="bar-row"><span>${esc(label || t('من غير فئة', 'No category'))}</span><span class="bar"><i data-w="${Math.max(2, Math.round((n / max) * 100))}"></i></span><b>${M.amount(n)}</b></div>`)
    .join('');
}

Views.reports = {
  icon: 'chart',
  color: 'c-violet',
  title: () => t('التقارير', 'Reports'),
  sub: () => t('الفلوس راحت فين', 'Where the money went'),
  toolbar: p => {
    p.currency ||= 'EGP';
    p.month ||= M.monthKey();
    return `<div class="toolbar"><input class="field" type="month" data-filter="month" value="${esc(p.month)}"><div class="chips">${M.CURRENCIES.map(c => `<button class="chip" data-filter-chip="currency" data-value="${c}" aria-pressed="${p.currency === c}">${c}</button>`).join('')}</div></div>`;
  },
  list: p => {
    const cur = p.currency || 'EGP',
      month = p.month || M.monthKey();
    const range = key => M.finance(S.db, `${key}-01`, M.lastDay(key));
    const now = range(month),
      before = range(M.addMonths(month, -1));
    const total = f => (f.spent[cur] || 0) + (f.paid[cur] || 0);
    const cats = {};
    for (const [c, v] of Object.entries(now.categories)) cats[c] = v[cur] || 0;
    for (const o of now.obligations.filter(o => o.isPaid && o.currency === cur)) cats[o.category || ''] = (cats[o.category || ''] || 0) + o.amount;
    const a = total(now),
      b = total(before);
    const change = b ? Math.round(((a - b) / b) * 100) : null;
    const months = Array.from({ length: 12 }, (_, i) => M.addMonths(month, i - 11)).map(key => ({ key, n: total(range(key)) }));
    const max = Math.max(1, ...months.map(m => m.n));
    const label = key => new Intl.DateTimeFormat(locale(), { month: 'short' }).format(new Date(key + '-01T00:00'));
    return `<div class="stats">${stat(t('الشهر ده', 'This month'), `${M.amount(a)} <small>${cur}</small>`, t('مصروفات + التزامات اتدفعت', 'spending + paid obligations'))}${stat(t('الشهر اللي فات', 'Last month'), `${M.amount(b)} <small>${cur}</small>`)}${stat(
      t('الفرق', 'Change'),
      change === null ? '—' : `${change > 0 ? '+' : ''}${num(change)}%`,
      '',
      change > 0 ? 'bad' : change < 0 ? 'ok' : ''
    )}${stat(t('لسه عليك الشهر ده', 'Still due this month'), `${M.amount(now.pending[cur] || 0)} <small>${cur}</small>`)}</div>
      <div class="home-grid"><section class="panel"><div class="card-h"><div class="title"><h2>${t('حسب الفئة', 'By category')}</h2></div></div><div class="card-b">${bars(cats)}</div></section>
      <section class="panel"><div class="card-h"><div class="title"><h2>${t('آخر 12 شهر', 'Last 12 months')}</h2></div></div><div class="card-b"><div class="months">${months
        .map(m => `<div class="m ${m.key === month ? 'now' : ''}" title="${esc(m.key)}: ${M.amount(m.n)} ${cur}"><i data-h="${Math.round((m.n / max) * 100)}"></i><small>${esc(label(m.key))}</small></div>`)
        .join('')}</div></div></section></div>`;
  }
};

/** Bar sizes go through CSSOM: the page's CSP forbids inline style attributes. */
function sizeBars(root) {
  for (const i of root.querySelectorAll('[data-w]')) i.style.width = i.dataset.w + '%';
  for (const i of root.querySelectorAll('[data-h]')) i.style.height = i.dataset.h + '%';
}
