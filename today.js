'use strict';
// The daily work surface: what needs attention now, and Ctrl+K to reach anything.

const timeText = date =>
  new Intl.DateTimeFormat(locale(), { hour: 'numeric', minute: '2-digit' }).format(date);

function countdownText(date) {
  const minutes = Math.round((date - Date.now()) / 60000);
  if (minutes <= 0) return tr('بدأ دلوقتي');
  if (minutes < 60) return `${tr('بعد')} ${fmt(minutes)} ${tr('دقيقة')}`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${tr('بعد')} ${fmt(hours)} ${tr('ساعة')}` : meetingWhen(date);
}

function todayMeetings() {
  return db.entries
    .filter(e => e.kind === 'meeting')
    .map(e => ({ e, at: nextMeeting(e) }))
    .filter(row => row.at)
    .sort((a, b) => a.at - b.at);
}

const todayCard = (title, count, body, footer = '') =>
  `<article class="today-card"><header><h2>${title}</h2>${count ? `<span class="today-count">${fmt(count)}</span>` : ''}</header>${body}${footer}</article>`;
const todayEmpty = text => `<p class="today-empty">${text}</p>`;

function meetingsCard() {
  const rows = todayMeetings(),
    next = rows[0],
    url = next && safeURL(next.e.url);
  if (!next) return todayCard(tr('الاجتماع الجاي'), 0, todayEmpty(tr('مفيش اجتماعات جاية.')));
  const others = rows
    .slice(1, 3)
    .map(
      r =>
        `<li><span data-user-content dir="auto">${esc(r.e.title)}</span><small>${esc(meetingWhen(r.at))}</small></li>`
    )
    .join('');
  return todayCard(
    tr('الاجتماع الجاي'),
    0,
    `<div class="today-next"><strong data-user-content dir="auto">${esc(next.e.title)}</strong><span class="today-when">${esc(countdownText(next.at))} · ${esc(timeText(next.at))}</span>${url ? `<a class="today-join" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${tr('انضم')} ↗</a>` : ''}</div>${others ? `<ul class="today-list">${others}</ul>` : ''}`
  );
}

function tasksCard() {
  const open = db.entries.filter(e => isTask(e) && !e.done);
  const rows = [...open].sort(byTaskUrgency).slice(0, 5);
  const list = rows
    .map(
      e =>
        `<li class="${taskOverdue(e) ? 'late' : ''}"><button class="today-check" data-action="done" data-id="${esc(e.id)}" aria-label="${tr('✓ تم')}">✓</button><span data-user-content dir="auto">${esc(e.title)}</span>${e.date ? `<small>${esc(taskOverdue(e) ? tr('متأخرة') : e.date.slice(0, 10))}</small>` : ''}</li>`
    )
    .join('');
  return todayCard(
    tr('المهام'),
    open.length,
    list ? `<ul class="today-list">${list}</ul>` : todayEmpty(tr('مفيش مهام مفتوحة.')),
    `<button class="today-link" data-goto="task">${tr('كل المهام')}</button>`
  );
}

function moneyCard() {
  const today = localDate(),
    limit = new Date();
  limit.setDate(limit.getDate() + 7);
  const soon = occurrences(db.expenses, 'month', today.slice(0, 7))
    .concat(occurrences(db.expenses, 'month', localDate(limit).slice(0, 7)))
    .filter(o => !o.isPaid && o.date >= today && o.date <= localDate(limit));
  const seen = new Set();
  const rows = [...overdueOccurrences(), ...soon].filter(o => {
    const id = o.id + o.date;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  const list = rows
    .slice(0, 5)
    .map(
      o =>
        `<li class="${o.date < today ? 'late' : ''}"><button class="today-check" data-action="pay" data-id="${esc(o.id)}" data-date="${esc(o.date)}" aria-label="${tr('✓ تسجيل الدفع')}">✓</button><span data-user-content dir="auto">${esc(o.title)}</span><small>${esc(o.date)} · ${fmtAmount(o.amount)} ${esc(o.currency)}</small></li>`
    )
    .join('');
  return todayCard(
    tr('فواتير تحتاج انتباهك'),
    rows.length,
    list ? `<ul class="today-list">${list}</ul>` : todayEmpty(tr('مفيش فواتير قريبة.')),
    `<button class="today-link" data-goto="expenses">${tr('كل المصروفات')}</button>`
  );
}

function deploysCard() {
  const rows = VaultFeatures.deployments(db.deployments).slice(0, 4);
  const list = rows
    .map(
      e =>
        `<li class="${['FAILED', 'ROLLED_BACK'].includes(e.status) ? 'late' : ''}"><span data-user-content dir="auto">${esc(e.moduleName)}</span><small>${esc(tr(e.environment))} · ${esc(tr(deployStatus[e.status] || e.status))}</small></li>`
    )
    .join('');
  return todayCard(
    tr('آخر عمليات النشر'),
    0,
    list ? `<ul class="today-list">${list}</ul>` : todayEmpty(tr('مفيش عمليات نشر مسجلة.')),
    `<button class="today-link" data-goto="deployments">${tr('كل عمليات النشر')}</button>`
  );
}

function favoritesRow() {
  const rows = db.entries.filter(e => e.favorite).slice(0, 8);
  if (!rows.length) return '';
  const chips = rows
    .map(e => {
      const url = safeURL(e.url);
      return url
        ? `<a class="today-chip" href="${esc(url)}" target="_blank" rel="noopener noreferrer" data-user-content dir="auto">${esc(e.title)}</a>`
        : `<button class="today-chip" data-action="edit" data-id="${esc(e.id)}" data-user-content dir="auto">${esc(e.title)}</button>`;
    })
    .join('');
  return `<div class="today-chips">${chips}</div>`;
}

function renderToday() {
  const panel = $('todayPanel');
  panel.hidden = view !== 'all' || !db;
  if (panel.hidden) return;
  panel.innerHTML =
    favoritesRow() +
    `<div class="today-grid">${meetingsCard()}${tasksCard()}${moneyCard()}${deploysCard()}</div>`;
}

$('todayPanel').onclick = event => {
  const go = event.target.closest('[data-goto]');
  if (go) {
    view = go.dataset.goto;
    render();
    window.scrollTo(0, 0);
    return;
  }
  if (event.target.closest('[data-action]')) $('list').onclick(event);
};
setInterval(() => {
  if (db && view === 'all' && !document.querySelector('dialog[open]')) renderToday();
}, 30000);
const renderBeforeToday = render;
render = function () {
  renderBeforeToday();
  if (db) renderToday();
};

// ---- Ctrl+K ------------------------------------------------------------------------------------

const palette = document.createElement('dialog');
palette.id = 'palette';
palette.innerHTML = `<input id="paletteInput" type="search" autocomplete="off" spellcheck="false" placeholder="" aria-label="Search everything" />
<ul id="paletteList" role="listbox"></ul>
<footer id="paletteHint"></footer>`;
document.body.append(palette);
let paletteRows = [],
  paletteIndex = 0;

function goTo(id) {
  view = id;
  $('search').value = '';
  render();
  window.scrollTo(0, 0);
}

function entryAction(e) {
  const url = safeURL(e.url);
  if (e.kind === 'credential' && e.secret)
    return { label: 'نسخ كلمة المرور', run: () => copySecret(e.secret) };
  if (e.kind === 'meeting' && url) return { label: 'انضم', run: () => desktopVault.openUrl(url) };
  if (url) return { label: 'فتح', run: () => desktopVault.openUrl(url) };
  if (e.kind === 'note' && e.noteType === 'query')
    return { label: 'نسخ', run: () => copyText(e.body) };
  return { label: 'عرض / تعديل', run: () => openEntry(e.id) };
}

function paletteSource() {
  const rows = [];
  for (const e of db.entries) {
    const action = entryAction(e),
      kind = isTask(e) ? 'مهمة' : sections.find(s => s[0] === e.kind)?.[2] || '';
    rows.push({
      title: e.title,
      detail: [tr(kind), e.environment, e.username].filter(Boolean).join(' · '),
      text: [e.title, e.environment, e.username, e.url, kind, e.imported ? '' : e.body.slice(0, 500)].join(' '),
      action: action.label,
      run: action.run,
      edit: () => openEntry(e.id),
      user: e.kind === 'credential' && e.username ? e.username : ''
    });
  }
  for (const e of db.deployments)
    rows.push({
      title: e.moduleName,
      detail: [tr(e.environment), tr(deployStatus[e.status] || e.status), e.version].filter(Boolean).join(' · '),
      text: [e.moduleName, e.environment, e.branchName, e.version, e.commitHash].join(' '),
      action: 'عرض / تعديل',
      run: () => deploymentEditor(e.id)
    });
  for (const e of db.expenses)
    rows.push({
      title: e.title,
      detail: `${fmtAmount(e.amount)} ${e.currency}`,
      text: [e.title, e.category, e.note].join(' '),
      action: 'عرض / تعديل',
      run: () => openExpense(e.id)
    });
  for (const [id, , name] of sections)
    rows.push({ title: tr(name), detail: tr('قسم'), text: tr(name), action: 'فتح', run: () => goTo(id) });
  rows.push(
    { title: tr('＋ إضافة جديدة'), detail: tr('إجراء'), text: 'new add', action: 'فتح', run: () => $('add').click() },
    { title: tr('مسودة سريعة'), detail: tr('إجراء'), text: 'scratch quick note', action: 'فتح', run: () => newScratch() },
    { title: tr('⚙ الإعدادات'), detail: tr('إجراء'), text: 'settings password', action: 'فتح', run: () => $('settings').click() },
    { title: tr('قفل الدفتر ↗'), detail: tr('إجراء'), text: 'lock', action: 'فتح', run: () => $('lock').click() }
  );
  return rows;
}

function paletteSearch(query) {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  const source = paletteSource();
  if (!tokens.length) return source.filter(r => r.detail === tr('قسم')).slice(0, 12);
  return source
    .map(row => {
      const hay = (row.title + ' ' + row.text).toLowerCase(),
        title = row.title.toLowerCase();
      if (!tokens.every(t => hay.includes(t))) return null;
      return { row, score: (title.startsWith(tokens[0]) ? 2 : 0) + (title.includes(tokens[0]) ? 1 : 0) };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .slice(0, 30)
    .map(r => r.row);
}

function drawPalette() {
  $('paletteList').innerHTML =
    paletteRows
      .map(
        (r, i) =>
          `<li role="option" aria-selected="${i === paletteIndex}" data-row="${i}"><span class="palette-title" data-user-content dir="auto">${esc(r.title)}</span><small data-user-content dir="auto">${esc(r.detail)}</small><kbd>${esc(tr(r.action))}</kbd></li>`
      )
      .join('') || `<li class="palette-none">${tr('مفيش نتايج')}</li>`;
  $('paletteList').querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
}

function openPalette() {
  if (!db || palette.open || document.querySelector('dialog[open]')) return;
  $('paletteInput').value = '';
  $('paletteInput').placeholder = tr('دوّر على أي حاجة…');
  $('paletteHint').textContent = tr('Enter تنفيذ · Ctrl+Enter تعديل · Shift+Enter نسخ اسم المستخدم · Esc إغلاق');
  paletteRows = paletteSearch('');
  paletteIndex = 0;
  drawPalette();
  palette.showModal();
  $('paletteInput').focus();
}

function runPalette(row, how) {
  if (!row) return;
  palette.close();
  if (how === 'user' && row.user) copyText(row.user);
  else if (how === 'edit' && row.edit) row.edit();
  else row.run();
}

$('paletteInput').addEventListener('input', () => {
  paletteRows = paletteSearch($('paletteInput').value);
  paletteIndex = 0;
  drawPalette();
});
palette.addEventListener('keydown', event => {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    paletteIndex = (paletteIndex + step + paletteRows.length) % Math.max(1, paletteRows.length);
    drawPalette();
  } else if (event.key === 'Enter') {
    event.preventDefault();
    runPalette(paletteRows[paletteIndex], event.ctrlKey ? 'edit' : event.shiftKey ? 'user' : 'run');
  }
});
$('paletteList').addEventListener('click', event => {
  const item = event.target.closest('[data-row]');
  if (item) runPalette(paletteRows[Number(item.dataset.row)], 'run');
});
palette.addEventListener('click', event => {
  if (event.target === palette) palette.close();
});
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    openPalette();
  }
});
const searchButton = document.createElement('button');
searchButton.id = 'paletteButton';
searchButton.type = 'button';
searchButton.className = 'ghost';
searchButton.textContent = 'بحث Ctrl+K';
searchButton.onclick = openPalette;
document.querySelector('.header-actions').prepend(searchButton);

desktopVault.onQuickCapture(() => {
  if (db) newScratch();
});
