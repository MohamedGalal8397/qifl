'use strict';
const F = VaultFeatures;
const featureViews = ['scratchpad', 'spending', 'deployments', 'audit'];
sections.push(
  ['scratchpad', '▧', 'Scratchpad'],
  ['spending', '◷', 'Actual expenses'],
  ['deployments', '↗', 'Deployments'],
  ['audit', '▤', 'Audit log'],
  ['task', '☑', 'المهام']
);
$('nav').insertAdjacentHTML(
  'beforeend',
  sections
    .slice(-5, -1)
    .map(
      ([id, icon, name]) => `<button data-view="${id}"><span class="nav-icon">${icon}</span>${name}</button>`
    )
    .join('')
);
$('nav')
  .querySelector('[data-view="note"]')
  .insertAdjacentHTML('afterend', '<button data-view="task"><span class="nav-icon">☑</span>المهام</button>');
const host = document.createElement('section');
host.id = 'featurePanel';
host.hidden = true;
$('list').before(host);
const el = (tag, html) => {
  const e = document.createElement(tag);
  e.innerHTML = html;
  document.body.append(e);
  return e;
};
const button = (action, label, id = '') =>
  `<button type="button" data-feature="${action}" data-id="${esc(id)}">${label}</button>`;
const options = (rows, selected = '') =>
  '<option value="">No folder</option>' +
  rows
    .map(f => `<option value="${esc(f.id)}" ${f.id === selected ? 'selected' : ''}>${esc(f.title)}</option>`)
    .join('');
function populateNoteFolders(selected = '') {
  $('noteFolder').innerHTML = options(db.noteFolders || [], selected);
}
function meetingFields() {
  const meeting = $('kind').value === 'meeting',
    previousDate = $('date').value;
  $('date').type = meeting ? 'date' : 'datetime-local';
  if (meeting) $('date').value = previousDate.slice(0, 10);
  for (const id of ['meetingFrequencyField', 'meetingTimeField', 'meetingStatusField'])
    $(id).hidden = !meeting;
  $('meetingTime').required = meeting;
  $('noteFolderField').hidden = $('kind').value !== 'note';
  if (meeting) {
    $('dateField').hidden = $('meetingFrequency').value === 'DAILY';
    $('date').required = $('meetingFrequency').value === 'ONCE';
  } else $('date').required = false;
}
$('meetingFrequency').onchange = meetingFields;
const baseRender = render;
let featurePage = 0,
  folderFilter = '',
  selectedScratch = new Set(),
  financeStart = '',
  financeEnd = '',
  financeCategory = '',
  expenseQuery = '',
  deploymentFilters = {};
render = function () {
  if (!db) return;
  F.migrate(db);
  baseRender();
  host.hidden = !featureViews.includes(view);
  $('list').hidden = !host.hidden;
  document.querySelector('.filters').hidden = !host.hidden;
  $('add').hidden = view === 'audit';
  if (!host.hidden) renderFeature();
};
const baseAdd = $('add').onclick;
$('add').onclick = () =>
  view === 'scratchpad'
    ? newScratch()
    : view === 'spending'
      ? transactionEditor()
      : view === 'deployments'
        ? deploymentEditor()
        : baseAdd();
$('nav').addEventListener('click', () => {
  featurePage = 0;
  deploymentFilters = {};
  auditType = '';
  listLimit = 60;
  $('envFilter').value = '';
  $('noteTypeFilter').value = '';
  $('noteFolderFilter').value = '';
  if (featureViews.includes(view)) renderFeature();
});
function money(values) {
  return (
    Object.entries(values)
      .map(([c, n]) => `${fmtAmount(n)} ${esc(c)}`)
      .join(' · ') || fmt(0)
  );
}
let auditType = '';
const deployStatus = { DEPLOYED: 'Deployed', IN_PROGRESS: 'In progress', FAILED: 'Failed', ROLLED_BACK: 'Rolled back' };
const auditEntities = {
  entries: 'Item',
  expenses: 'Obligation',
  scratchpads: 'Scratchpad',
  scratchFolders: 'Scratchpad folder',
  noteFolders: 'Note folder',
  transactions: 'Actual expense',
  deployments: 'Deployment',
  security: 'Security'
};
const auditActions = {
  CREATE: 'Added',
  UPDATE: 'Edited',
  DELETE: 'Deleted',
  RESTORE: 'Restored',
  PASSWORD_CHANGED: 'Password changed',
  PASSWORD_RESET: 'Password reset with recovery code',
  RECOVERY_CODE_CREATED: 'Recovery code created',
  DURESS_CONFIGURED: 'Duress password set',
  DURESS_DISABLED: 'Duress password turned off'
};
function auditName(e) {
  const row = (db[e.entityType] || []).find(x => x.id === e.entityId);
  if (!row) return '';
  return row.title || row.moduleName || String(row.body || '').split('\n')[0].slice(0, 60);
}
function page(rows, card) {
  featurePage = Math.min(featurePage, Math.max(0, Math.ceil(rows.length / 30) - 1));
  return (
    rows
      .slice(featurePage * 30, featurePage * 30 + 30)
      .map(card)
      .join('') || '<p class="empty">No matching records.</p>'
  );
}
function pager(n) {
  return `<div class="modal-actions">${featurePage ? button('prev', 'Previous') : ''}<span>${featurePage + 1} / ${Math.max(1, Math.ceil(n / 30))}</span>${(featurePage + 1) * 30 < n ? button('next', 'Next') : ''}</div>`;
}
function renderFeature() {
  $('stats').innerHTML = '';
  $('add').textContent =
    view === 'scratchpad' ? '＋ Quick note' : view === 'spending' ? '＋ Add expense' : '＋ Add deployment';
  const search = `<label>Search<input id="featureSearch" value="${esc(deploymentFilters.search || '')}" type="search"></label>`;
  let rows = [];
  if (view === 'scratchpad') {
    rows = db.scratchpads
      .filter(
        e =>
          (!folderFilter || e.folderId === folderFilter) &&
          (!deploymentFilters.search || e.body.toLowerCase().includes(deploymentFilters.search.toLowerCase()))
      )
      .sort((a, b) => b.updated.localeCompare(a.updated));
    host.innerHTML = `<div class="filters">${search}<label>Folder<select id="scratchFilter"><option value="">All folders</option>${db.scratchFolders.map(f => `<option value="${esc(f.id)}" ${folderFilter === f.id ? 'selected' : ''}>${esc(f.title)}</option>`).join('')}</select></label>${button('folder-new', 'New folder')}${folderFilter ? button('folder-rename', 'Rename folder', folderFilter) + button('folder-delete', 'Delete folder', folderFilter) : ''}</div><div class="modal-actions">${button('scratch-selected', 'Clear selected')}${button('scratch-all', 'Clear all temporary entries')}</div><div class="cards">${page(rows, e => `<article class="card"><label class="checkbox"><input type="checkbox" data-select-scratch="${esc(e.id)}" ${selectedScratch.has(e.id) ? 'checked' : ''}> Select</label><p data-user-content dir="auto">${esc(e.body.slice(0, 220) || 'Empty scratchpad')}</p><small>${esc(whenText(e.updated))}</small><div class="card-actions">${button('scratch-edit', 'Open', e.id)}${button('scratch-convert', 'Convert to note', e.id)}${button('scratch-delete', 'Clear', e.id)}</div></article>`)}</div>${pager(rows.length)}`;
  } else if (view === 'spending') {
    if (!financeStart) {
      financeStart = localDate().slice(0, 7) + '-01';
      financeEnd = localDate(new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0));
    }
    const report = F.finance(db, financeStart, financeEnd, occurrences, localDate(), financeCategory);
    rows = report.actual.filter(e => F.expenseMatches(e, expenseQuery));
    $('stats').innerHTML =
      stat('Actual spending', money(report.spent), `${fmt(report.actual.length)} ${tr('expenses')}`, '◷') +
      stat('Required payments', money(report.required), 'Due in selected period', '◷') +
      stat('Paid obligations', money(report.paid), 'Separate from actual expenses', '✓') +
      stat(
        'Pending / overdue',
        money(report.pending) + ' / ' + money(report.overdue),
        'Unpaid obligations; overdue is a subset',
        '!'
      );
    host.innerHTML = `<div class="filters"><label>Search expenses<input id="expenseTextSearch" type="search" value="${esc(expenseQuery)}" placeholder="Title, description, category or notes"></label><label>Month<input id="financeMonth" type="month" value="${financeStart.slice(0, 7)}"></label><label>From<input id="financeStart" type="date" value="${financeStart}"></label><label>To<input id="financeEnd" type="date" value="${financeEnd}"></label><label>Category<select id="financeCategory"><option value="">All categories</option>${[...new Set([...db.transactions, ...db.expenses].map(e => e.category))].map(c => `<option value="${esc(c)}" ${financeCategory === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label></div><p>Actual expenses record money spent. Marking an obligation paid does not add an actual expense.</p><h3>Spending by category</h3>${Object.entries(
      report.categories
    )
      .map(([c, v]) => `<p>${esc(c)}: ${money(v)}</p>`)
      .join('')}<div class="cards">${page(
      rows.sort((a, b) => b.expenseDate.localeCompare(a.expenseDate)),
      e =>
        `<article class="card"><span class="badge">${esc(e.category)}</span><h3 data-user-content>${esc(e.title)}</h3><div class="amount">${money(F.sum([e]))}</div><p>${esc(e.expenseDate)}</p><p data-user-content>${esc(e.notes)}</p><div class="card-actions">${button('transaction-edit', 'Edit', e.id)}${button('transaction-delete', 'Delete', e.id)}</div></article>`
    )}</div>${pager(rows.length)}<h3>Obligations in this date range</h3><p>Manage recurring bills and payments in the existing Expenses section.</p><div class="cards">${report.obligations.slice(0, 30).map(expenseCard).join('')}</div>${report.obligations.length > 30 ? '<p>More obligations are available in Expenses.</p>' : ''}`;
  } else if (view === 'deployments') {
    rows = F.deployments(db.deployments, deploymentFilters);
    const running = new Map();
    for (const e of F.deployments(db.deployments).filter(e => e.status === 'DEPLOYED'))
      if (!running.has(e.moduleName + '|' + e.environment)) running.set(e.moduleName + '|' + e.environment, e.id);
    const parts = (...values) => values.filter(Boolean).map(esc).join(' · ');
    host.innerHTML = `<div class="filters">${search}<label>Environment<select id="deployEnv"><option value="">All environments</option>${['Development', 'Staging', 'Production'].map(e => `<option value="${esc(e)}" ${deploymentFilters.environment === e ? 'selected' : ''}>${e}</option>`).join('')}</select></label><label>Module<input id="deployModule" value="${esc(deploymentFilters.module || '')}"></label><label>Branch<input id="deployBranch" value="${esc(deploymentFilters.branch || '')}"></label><label>From<input id="deployStart" type="date" value="${esc(deploymentFilters.start || '')}"></label><label>To<input id="deployEnd" type="date" value="${esc(deploymentFilters.end || '')}"></label></div><div class="cards">${page(rows, e => `<article class="card"><div class="card-top"><span class="badge">${esc(e.environment)}</span><span class="badge ${e.status === 'DEPLOYED' ? 'green' : ['FAILED', 'ROLLED_BACK'].includes(e.status) ? 'red' : ''}">${esc(deployStatus[e.status] || e.status)}</span>${running.get(e.moduleName + '|' + e.environment) === e.id ? '<span class="badge green">Running now</span>' : ''}</div><h3 data-user-content dir="auto">${esc(e.moduleName)}</h3><p data-user-content dir="ltr">${parts(e.branchName, e.version, e.commitHash)}</p><p class="help">${parts(e.deploymentDate, e.deploymentTime, e.deployer)}</p>${e.notes ? `<p data-user-content dir="auto">${esc(e.notes)}</p>` : ''}<div class="card-actions">${button('deployment-clone', 'Repeat', e.id)}${button('deployment-edit', 'Edit', e.id)}${button('deployment-delete', 'Delete', e.id)}</div></article>`)}</div>${pager(rows.length)}`;
  } else {
    const term = (deploymentFilters.search || '').toLowerCase();
    rows = [...db.audit]
      .reverse()
      .filter(e => !auditType || e.entityType === auditType)
      .filter(
        e =>
          !term ||
          [tr(auditActions[e.action] || e.action), tr(auditEntities[e.entityType] || e.entityType), auditName(e)]
            .join(' ')
            .toLowerCase()
            .includes(term)
      );
    let lastDay = '';
    host.innerHTML = `<div class="filters">${search}<label>Type<select id="auditType"><option value="">All types</option>${Object.entries(auditEntities).map(([k, v]) => `<option value="${k}" ${auditType === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label></div><p class="help">Passwords and note text are never written to this log.</p><div class="audit-list">${page(rows, e => {
      const day = whenText(e.timestamp, true),
        heading = day !== lastDay ? `<h3 class="audit-day">${esc(day)}</h3>` : '';
      lastDay = day;
      const time = new Intl.DateTimeFormat(locale(), { timeStyle: 'short' }).format(new Date(e.timestamp));
      return `${heading}<div class="audit-row"><time>${esc(time)}</time><b>${esc(auditActions[e.action] || e.action)}</b><span>${esc(auditEntities[e.entityType] || e.entityType)}</span><span class="audit-name" data-user-content dir="auto">${esc(auditName(e))}</span>${e.metadata?.sensitiveFieldsChanged ? '<small>Private data changed</small>' : ''}</div>`;
    })}</div>${pager(rows.length)}`;
  }
  $('count').textContent = fmt(rows.length);
  host.querySelectorAll('input:not([type=checkbox]),select').forEach(
    input =>
      (input.onchange = () => {
        const id = input.id;
        if (id === 'expenseTextSearch') expenseQuery = input.value;
        else if (id === 'featureSearch') deploymentFilters.search = input.value;
        else if (id === 'scratchFilter') folderFilter = input.value;
        else if (id === 'auditType') auditType = input.value;
        else if (id === 'financeMonth' && input.value) {
          const [y, m] = input.value.split('-').map(Number);
          financeStart = input.value + '-01';
          financeEnd = localDate(new Date(y, m, 0));
        } else if (id === 'financeStart') financeStart = input.value;
        else if (id === 'financeEnd') financeEnd = input.value;
        else if (id === 'financeCategory') financeCategory = input.value;
        else {
          const map = {
            deployEnv: 'environment',
            deployModule: 'module',
            deployBranch: 'branch',
            deployStart: 'start',
            deployEnd: 'end'
          };
          if (map[id]) deploymentFilters[map[id]] = input.value;
        }
        featurePage = 0;
        renderFeature();
      })
  );
  for (const id of ['featureSearch', 'expenseTextSearch', 'deployModule', 'deployBranch']) {
    const box = $(id);
    if (box) box.oninput = () => {
      clearTimeout(renderFeature.typing);
      renderFeature.typing = setTimeout(() => {
        box.onchange();
        const next = $(id);
        next?.focus();
        next?.setSelectionRange(next.value.length, next.value.length);
      }, 250);
    };
  }
  host
    .querySelectorAll('[data-select-scratch]')
    .forEach(
      input =>
        (input.onchange = () =>
          input.checked
            ? selectedScratch.add(input.dataset.selectScratch)
            : selectedScratch.delete(input.dataset.selectScratch))
    );
}
function formDialog(title, fields, onSave) {
  const dialog = el(
    'dialog',
    `<form><div class="modal-heading"><h2>${title}</h2><button type="button" data-cancel>×</button></div><div class="form-grid">${fields}</div><p role="alert" class="form-error"></p><div class="modal-actions"><button class="primary">Save</button><button type="button" data-cancel>Cancel</button></div></form>`
  );
  dialog.querySelectorAll('[data-cancel]').forEach(b => (b.onclick = () => dialog.close()));
  dialog.onclose = () => dialog.remove();
  dialog.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const form = e.target;
    if (form.dataset.submitting) return;
    form.dataset.submitting = 'true';
    const b = e.submitter || form.querySelector('.primary'),
      label = b.textContent;
    b.disabled = true;
    b.textContent = 'Saving…';
    dialog.querySelector('.form-error').textContent = '';
    try {
      if (await onSave(Object.fromEntries(new FormData(form)))) {
        dialog.close();
        toast('Saved successfully');
      } else
        dialog.querySelector('.form-error').textContent =
          commit.lastError || 'Could not save. Your form has been kept. Please retry.';
    } catch (error) {
      dialog.querySelector('.form-error').textContent = errorText(error.message);
    } finally {
      delete form.dataset.submitting;
      b.disabled = false;
      b.textContent = label;
    }
  };
  dialog.showModal();
  return dialog;
}
const input = (name, label, value = '', type = 'text', required = false) =>
  `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${required ? 'required' : ''} ${type === 'number' ? 'min="0.01" max="1000000000000" step="0.01"' : ''}></label>`;
const select = (name, label, values, value, labels = {}) =>
  `<label>${label}<select name="${name}">${values.map(v => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(labels[v] || v)}</option>`).join('')}</select></label>`;
function transactionEditor(id) {
  const e = db.transactions.find(e => e.id === id) || {};
  formDialog(
    'Actual expense',
    input('title', 'Description', e.title, 'text', true) +
      input('amount', 'Amount', e.amount, 'number', true) +
      select('currency', 'Currency', ['EGP', 'USD', 'EUR', 'SAR', 'AED'], e.currency) +
      input('category', 'Category', e.category || 'Other', 'text', true) +
      input('expenseDate', 'Expense date', e.expenseDate || localDate(), 'date', true) +
      input('notes', 'Notes', e.notes),
    async values => {
      const row = {
        ...e,
        ...values,
        id: id || crypto.randomUUID(),
        amount: Number(values.amount),
        createdAt: e.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      const candidate = structuredClone(db);
      candidate.transactions = candidate.transactions.filter(x => x.id !== row.id);
      candidate.transactions.push(row);
      F.validate(candidate);
      return commit(() => {
        db.transactions = candidate.transactions;
      });
    }
  );
}
function deploymentEditor(id, repeatOf) {
  const source = db.deployments.find(e => e.id === (id || repeatOf)) || {};
  const e = repeatOf ? { ...source, id: undefined, createdAt: undefined, deploymentDate: '', deploymentTime: '', commitHash: '', status: 'DEPLOYED', notes: '' } : source;
  formDialog(
    'Deployment record',
    input('moduleName', 'Module', e.moduleName, 'text', true) +
      select('environment', 'Environment', ['Development', 'Staging', 'Production'], e.environment) +
      input('branchName', 'Branch', e.branchName, 'text', true) +
      input('deploymentDate', 'Deployment date', e.deploymentDate || localDate(), 'date', true) +
      input('deploymentTime', 'Time (optional)', e.deploymentTime, 'time') +
      select('status', 'Status', ['DEPLOYED', 'IN_PROGRESS', 'FAILED', 'ROLLED_BACK'], e.status, deployStatus) +
      input('version', 'Version / tag', e.version) +
      input('commitHash', 'Commit hash', e.commitHash) +
      input('deployer', 'Deployer', e.deployer) +
      input('notes', 'Notes', e.notes),
    async values => {
      const row = {
        ...e,
        ...values,
        id: id || crypto.randomUUID(),
        createdAt: e.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      const candidate = structuredClone(db);
      candidate.deployments = candidate.deployments.filter(x => x.id !== row.id);
      candidate.deployments.push(row);
      F.validate(candidate);
      return commit(() => {
        db.deployments = candidate.deployments;
      });
    }
  );
}
async function featureAction(action, id) {
  if (action === 'prev' || action === 'next') {
    featurePage += action === 'prev' ? -1 : 1;
    return renderFeature();
  }
  if (action === 'scratch-edit') return scratchEdit(id);
  if (action === 'transaction-edit') return transactionEditor(id);
  if (action === 'deployment-clone') return deploymentEditor(null, id);
  if (action === 'deployment-edit') return deploymentEditor(id);
  if (action === 'folder-new' || action === 'folder-rename' || action === 'note-folder')
    return formDialog(
      'Folder',
      input('title', 'Folder name', db.scratchFolders.find(f => f.id === id)?.title, 'text', true),
      values =>
        commit(() => {
          if (!values.title.trim()) throw Error('Name required');
          const collection = action === 'note-folder' ? db.noteFolders : db.scratchFolders;
          if (action === 'folder-rename') collection.find(f => f.id === id).title = values.title;
          else collection.push({ id: crypto.randomUUID(), title: values.title });
        })
    );
  if (action === 'folder-delete') {
    if (confirm('Delete this folder? Its scratchpads will move to No folder.'))
      await commit(() => {
        db.scratchFolders = db.scratchFolders.filter(f => f.id !== id);
        db.scratchpads.filter(e => e.folderId === id).forEach(e => (e.folderId = ''));
        folderFilter = '';
      });
    return;
  }
  if (action === 'scratch-convert') {
    const e = db.scratchpads.find(e => e.id === id);
    return formDialog(
      'Convert to permanent note',
      input('title', 'Title', e.body.split('\n')[0].slice(0, 100), 'text', true) +
        `<label>Destination folder<select name="folderId">${options(db.noteFolders)}</select></label>`,
      values =>
        commit(() => {
          db.entries.push({
            id: crypto.randomUUID(),
            kind: 'note',
            noteType: 'other',
            title: values.title,
            body: e.body,
            folderId: values.folderId,
            environment: '',
            favorite: false,
            updated: new Date().toISOString(),
            createdAt: e.createdAt,
            convertedFrom: e.id,
            url: '',
            username: '',
            secret: '',
            date: ''
          });
          db.scratchpads = db.scratchpads.filter(x => x.id !== id);
        })
    );
  }
  if (action.startsWith('scratch-')) {
    const ids =
      action === 'scratch-all'
        ? new Set(db.scratchpads.map(e => e.id))
        : action === 'scratch-selected'
          ? selectedScratch
          : new Set([id]);
    if (ids.size && confirm(`Permanently clear ${ids.size} temporary entries? Permanent notes are kept.`))
      await commit(() => {
        db.scratchpads = db.scratchpads.filter(e => !ids.has(e.id));
        selectedScratch = new Set();
      });
    return;
  }
  if (action === 'transaction-delete' || action === 'deployment-delete') {
    if (confirm('Permanently delete this record?'))
      await commit(() => {
        const k = action === 'transaction-delete' ? 'transactions' : 'deployments';
        db[k] = db[k].filter(e => e.id !== id);
      });
  }
}
host.onclick = e => {
  const b = e.target.closest('[data-feature]');
  if (b) featureAction(b.dataset.feature, b.dataset.id).catch(error => toast(error.message));
  else if (e.target.closest('[data-action]')) $('list').onclick(e);
};
$('list').addEventListener('click', e => {
  const b = e.target.closest('[data-history]');
  if (!b) return;
  const id = b.dataset.history,
    versions = db.queryVersions.filter(v => v.entityId === id).sort((a, b) => b.version - a.version);
  const dialog = el(
    'dialog',
    `<h2>Query history</h2><button data-close-history>Close</button>${versions.length ? versions.map(v => `<section><h3>Version ${v.version} · ${esc(v.timestamp)}</h3><h4 data-user-content>${esc(v.snapshot.title)}</h4><pre data-user-content dir="auto">${esc(v.snapshot.body)}</pre>${button('restore-query', 'Restore as new version', v.id)}</section>`).join('') : '<p>History starts with your next saved edit.</p>'}`
  );
  dialog.querySelector('[data-close-history]').onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  dialog.onclick = async ev => {
    const restore = ev.target.closest('[data-feature="restore-query"]');
    if (!restore || !confirm('Restore this query as a new version?')) return;
    const version = versions.find(v => v.id === restore.dataset.id);
    if (
      await commit(() => {
        const entry = db.entries.find(e => e.id === id);
        Object.assign(entry, version.snapshot, { updated: new Date().toISOString() });
        entry.restoredFromVersion = version.version;
        entry.restorationId = crypto.randomUUID();
      })
    )
      dialog.close();
  };
  dialog.showModal();
});
$('dataDialog').querySelector('.modal-heading').insertAdjacentHTML(
  'afterend',
  '<h3>Security</h3><div class="modal-actions"><button id="changePassword" type="button">Change password</button><button id="recoverySettings" type="button">Recovery code</button><button id="duressSettings" type="button">Duress password</button></div><label>Lock automatically after<select id="autoLock"><option value="1">1 minute</option><option value="5">5 minutes</option><option value="15">15 minutes</option><option value="30">30 minutes</option><option value="0">Never</option></select></label><p>Recovery works only if you create a recovery code before losing your password. Keep it outside this notebook.</p><h3>Your data</h3>'
);
$('autoLock').onchange = event =>
  commit(() => {
    db.settings.autoLockMinutes = Number(event.target.value);
  });
// Stays open until the user confirms, because the code is never shown again.
function showRecoveryCode(code, onDone) {
  const dialog = el(
    'dialog',
    `<h2>Save your recovery code</h2><p>This is the only way back in if you forget your password. It is shown once. Keep it somewhere safe, outside this app.</p><textarea class="recovery-code" readonly rows="2" dir="ltr" aria-label="Recovery code">${esc(code)}</textarea><div class="modal-actions"><button type="button" data-recovery-copy class="ghost">Copy</button></div><label class="checkbox"><input type="checkbox" data-recovery-saved> I saved this code</label><div class="modal-actions"><button type="button" data-recovery-done class="primary" disabled>Continue</button></div>`
  );
  const done = dialog.querySelector('[data-recovery-done]');
  dialog.addEventListener('cancel', event => event.preventDefault());
  dialog.querySelector('[data-recovery-saved]').onchange = event => (done.disabled = !event.target.checked);
  dialog.querySelector('[data-recovery-copy]').onclick = () => copySecret(code);
  done.onclick = () => dialog.close();
  dialog.onclose = () => {
    dialog.remove();
    onDone?.();
  };
  dialog.showModal();
}
function noteFolderForm(title, value, apply) {
  formDialog(title, input('title', 'Folder name', value, 'text', true), values =>
    commit(() => apply(values.title.trim()))
  );
}
$('noteFolderNew').onclick = () =>
  noteFolderForm('New folder', '', title => {
    if (!title) throw Error('Name required');
    db.noteFolders.push({ id: crypto.randomUUID(), title });
  });
$('noteFolderRename').onclick = () => {
  const id = $('noteFolderFilter').value;
  noteFolderForm('Rename folder', db.noteFolders.find(f => f.id === id)?.title, title => {
    if (!title) throw Error('Name required');
    db.noteFolders.find(f => f.id === id).title = title;
  });
};
$('noteFolderDelete').onclick = async () => {
  const id = $('noteFolderFilter').value;
  if (!confirm('Delete this folder? Its notes stay and move to No folder.')) return;
  $('noteFolderFilter').value = '';
  await commit(() => {
    db.noteFolders = db.noteFolders.filter(f => f.id !== id);
    for (const e of db.entries) if (e.folderId === id) e.folderId = '';
  });
};
$('changePassword').onclick = () =>
  formDialog(
    'Change password',
    input('current', 'Current password', '', 'password', true) +
      input('next', 'New password', '', 'password', true) +
      input('confirm', 'Confirm new password', '', 'password', true) +
      '<p>All your data stays exactly as it is. Old backups keep their old password.</p>',
    async values => {
      if (values.next !== values.confirm) throw Error('Passwords do not match');
      await commitQueue;
      await desktopVault.changePassword(values.current, values.next, null);
      return true;
    }
  );
$('recoverySettings').onclick = () =>
  formDialog(
    'Recovery code',
    input('password', 'Current password', '', 'password', true) +
      '<p>A new code replaces any earlier one.</p>',
    async values => {
      const code = await desktopVault.newRecoveryCode(values.password);
      showRecoveryCode(code);
      return true;
    }
  );
$('duressSettings').onclick = () =>
  formDialog(
    'Duress password',
    input('password', 'Current password', '', 'password', true) +
      input('duress', 'New duress password', '', 'password') +
      '<label class="checkbox"><input type="checkbox" name="disable">Turn off the duress password</label><p>A duress password opens a separate empty notebook. Setting a new one clears the previous empty notebook.</p>',
    async values => {
      if (values.disable) await desktopVault.disableDuress(values.password);
      else {
        if (!values.duress) throw Error('Enter a duress password');
        await desktopVault.setDuress(values.password, values.duress);
      }
      return true;
    }
  );
$('forgotPassword').onclick = () =>
  formDialog(
    'Recover notebook',
    input('code', 'Recovery code', '', 'text', true) +
      input('password', 'New password', '', 'password', true) +
      input('confirm', 'Confirm new password', '', 'password', true) +
      '<p>Your data stays as it is. You will get a new recovery code, because each one works only once.</p>',
    async values => {
      if (values.password !== values.confirm) throw Error('Passwords do not match');
      const fresh = await desktopVault.recover(values.code, values.password, null);
      showRecoveryCode(fresh, () => location.reload());
      return true;
    }
  );
