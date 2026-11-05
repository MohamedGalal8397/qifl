'use strict';
const F = VaultFeatures;
const featureViews = ['scratchpad', 'spending', 'deployments', 'audit'];
sections.push(
  ['scratchpad', '▧', 'Scratchpad'],
  ['spending', '◷', 'Actual expenses'],
  ['deployments', '↗', 'Deployments'],
  ['audit', '▤', 'Audit log']
);
$('nav').insertAdjacentHTML(
  'beforeend',
  sections
    .slice(-4)
    .map(
      ([id, icon, name]) => `<button data-view="${id}"><span class="nav-icon">${icon}</span>${name}</button>`
    )
    .join('')
);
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
  if (featureViews.includes(view)) renderFeature();
});
function money(values) {
  return (
    Object.entries(values)
      .map(([c, n]) => `${fmtAmount(n)} ${esc(c)}`)
      .join(' · ') || fmt(0)
  );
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
  $('overviewBanner').hidden = true;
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
    host.innerHTML = `<div class="filters">${search}<label>Folder<select id="scratchFilter"><option value="">All folders</option>${db.scratchFolders.map(f => `<option value="${esc(f.id)}" ${folderFilter === f.id ? 'selected' : ''}>${esc(f.title)}</option>`).join('')}</select></label>${button('folder-new', 'New folder')}${folderFilter ? button('folder-rename', 'Rename folder', folderFilter) + button('folder-delete', 'Delete folder', folderFilter) : ''}</div><div class="modal-actions">${button('scratch-selected', 'Clear selected')}${button('scratch-all', 'Clear all temporary entries')}${button('note-folder', 'New permanent note folder')}</div><div class="cards">${page(rows, e => `<article class="card"><label class="checkbox"><input type="checkbox" data-select-scratch="${esc(e.id)}" ${selectedScratch.has(e.id) ? 'checked' : ''}> Select</label><p data-user-content dir="auto">${esc(e.body.slice(0, 220) || 'Empty scratchpad')}</p><small>${esc(e.updated)}</small><div class="card-actions">${button('scratch-edit', 'Open', e.id)}${button('scratch-convert', 'Convert to note', e.id)}${button('scratch-delete', 'Clear', e.id)}</div></article>`)}</div>${pager(rows.length)}`;
  } else if (view === 'spending') {
    if (!financeStart) {
      financeStart = localDate().slice(0, 7) + '-01';
      financeEnd = localDate(new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0));
    }
    const report = F.finance(db, financeStart, financeEnd, occurrences, localDate(), financeCategory);
    rows = report.actual.filter(e => F.expenseMatches(e, expenseQuery));
    $('stats').innerHTML =
      stat('Actual spending', money(report.spent), `${report.actual.length} expenses`, '◷') +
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
    const latest = new Map();
    for (const e of F.deployments(db.deployments))
      if (!latest.has(e.moduleName + '|' + e.environment))
        latest.set(e.moduleName + '|' + e.environment, e.id);
    host.innerHTML = `<div class="filters">${search}<label>Environment<select id="deployEnv"><option value="">All environments</option>${['Development', 'Staging', 'Production'].map(e => `<option value="${esc(e)}" ${deploymentFilters.environment === e ? 'selected' : ''}>${e}</option>`).join('')}</select></label><label>Module<input id="deployModule" value="${esc(deploymentFilters.module || '')}"></label><label>Branch<input id="deployBranch" value="${esc(deploymentFilters.branch || '')}"></label><label>From<input id="deployStart" type="date" value="${esc(deploymentFilters.start || '')}"></label><label>To<input id="deployEnd" type="date" value="${esc(deploymentFilters.end || '')}"></label></div><p>Development = DEV · Staging = UAT · Production = PROD. Latest marks the newest recorded attempt; failed or rolled-back attempts do not establish what is running.</p><div class="cards">${page(rows, e => `<article class="card"><span class="badge">${esc(e.environment)} · ${esc(e.status)}${latest.get(e.moduleName + '|' + e.environment) === e.id ? ' · Latest' : ''}</span><h3 data-user-content>${esc(e.moduleName)}</h3><p data-user-content>${esc(e.branchName)} · ${esc(e.version)} · ${esc(e.commitHash)}</p><p>${esc(e.deploymentDate)} ${esc(e.deploymentTime)}</p><p data-user-content>${esc(e.deployer)} · ${esc(e.notes)}</p><div class="card-actions">${button('deployment-edit', 'Edit', e.id)}${button('deployment-delete', 'Delete', e.id)}</div></article>`)}</div>${pager(rows.length)}`;
  } else {
    rows = [...db.audit]
      .reverse()
      .filter(
        e =>
          !deploymentFilters.search ||
          JSON.stringify(e).toLowerCase().includes(deploymentFilters.search.toLowerCase())
      );
    host.innerHTML = `${search}<p>Local vault activity. Secret values and query text are excluded from this log.</p>${page(rows, e => `<article class="card"><b>${esc(e.action)} · ${esc(e.entityType)}</b><p>${esc(e.timestamp)} · ${esc(e.userId)}</p><small>${esc(e.entityId)}</small><p>${esc(JSON.stringify(e.metadata || {}))}</p></article>`)}${pager(rows.length)}`;
  }
  $('count').textContent = fmt(rows.length);
  host.querySelectorAll('input:not([type=checkbox]),select').forEach(
    input =>
      (input.onchange = () => {
        const id = input.id;
        if (id === 'expenseTextSearch') expenseQuery = input.value;
        else if (id === 'featureSearch') deploymentFilters.search = input.value;
        else if (id === 'scratchFilter') folderFilter = input.value;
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
const scratchDialog = el(
  'dialog',
  '<form method="dialog"><div class="modal-heading"><h2>Scratchpad</h2><button value="close">Close</button></div></form><label>Folder<select id="scratchFolder"></select></label><label>Quick notes<textarea id="scratchBody" rows="14" dir="auto" placeholder="Write or paste anything…"></textarea></label><p id="scratchSave" role="status">Saved</p><button id="scratchRetry" type="button">Retry save</button>'
);
let scratchId = null,
  scratchTimer = null,
  scratchDirty = false,
  scratchRevision = 0;
async function flushScratch() {
  clearTimeout(scratchTimer);
  if (!scratchDirty || !scratchId || !db) return;
  const id = scratchId,
    body = $('scratchBody').value,
    folderId = $('scratchFolder').value,
    revision = scratchRevision;
  $('scratchSave').textContent = 'Saving…';
  const ok = await commit(() => {
    const entry = db.scratchpads.find(e => e.id === id);
    if (!entry) throw Error('Missing scratchpad');
    Object.assign(entry, { body, folderId, updated: new Date().toISOString() });
  });
  if (revision === scratchRevision) {
    scratchDirty = !ok;
    $('scratchSave').textContent = ok
      ? 'Saved'
      : 'Failed to save — your draft is still here. Retry before closing.';
  }
  return ok && !scratchDirty;
}
function scratchEdit(id) {
  scratchId = id;
  const e = db.scratchpads.find(e => e.id === id);
  $('scratchBody').value = e.body;
  $('scratchFolder').innerHTML = options(db.scratchFolders, e.folderId);
  $('scratchSave').textContent = 'Saved';
  scratchDirty = false;
  scratchDialog.showModal();
  $('scratchBody').focus();
}
async function newScratch() {
  const id = crypto.randomUUID();
  if (
    await commit(() =>
      db.scratchpads.push({
        id,
        body: '',
        folderId: folderFilter,
        createdAt: new Date().toISOString(),
        updated: new Date().toISOString()
      })
    )
  )
    scratchEdit(id);
}
for (const id of ['scratchBody', 'scratchFolder'])
  $(id).oninput = () => {
    scratchDirty = true;
    scratchRevision++;
    $('scratchSave').textContent = 'Saving…';
    clearTimeout(scratchTimer);
    scratchTimer = setTimeout(flushScratch, 400);
  };
$('scratchRetry').onclick = flushScratch;
scratchDialog.addEventListener('cancel', e => {
  if (scratchDirty) {
    e.preventDefault();
    flushScratch();
  }
});
scratchDialog.querySelector('form').onsubmit = async e => {
  e.preventDefault();
  if (!scratchDirty || (await flushScratch())) scratchDialog.close();
};
window.addEventListener('beforeunload', e => {
  if (scratchDirty) {
    flushScratch();
    e.preventDefault();
    e.returnValue = '';
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) flushScratch();
});
const oldLock = $('lock').onclick;
$('lock').onclick = async () => {
  if (scratchDirty && !(await flushScratch())) return;
  await commitQueue;
  oldLock();
};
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
      dialog.querySelector('.form-error').textContent = error.message;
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
const select = (name, label, values, value) =>
  `<label>${label}<select name="${name}">${values.map(v => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>`;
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
function deploymentEditor(id) {
  const e = db.deployments.find(e => e.id === id) || {};
  formDialog(
    'Deployment record',
    input('moduleName', 'Module', e.moduleName, 'text', true) +
      select('environment', 'Environment', ['Development', 'Staging', 'Production'], e.environment) +
      input('branchName', 'Branch', e.branchName, 'text', true) +
      input('deploymentDate', 'Deployment date', e.deploymentDate || localDate(), 'date', true) +
      input('deploymentTime', 'Time (optional)', e.deploymentTime, 'time') +
      select('status', 'Status', ['DEPLOYED', 'IN_PROGRESS', 'FAILED', 'ROLLED_BACK'], e.status) +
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
$('dataDialog').insertAdjacentHTML(
  'beforeend',
  '<h3>Security</h3><button id="securitySettings" type="button">Duress password & recovery</button><p>Desktop recovery uses a single-use recovery code. Configure it before losing your password. Keep it outside this notebook.</p>'
);
$('gateRestore')
  .closest('label')
  .insertAdjacentHTML(
    'beforebegin',
    '<button id="forgotPassword" type="button" class="ghost">Forgot Password?</button>'
  );
$('securitySettings').onclick = () => {
  if (!window.desktopVault) {
    toast('Duress and recovery require the desktop app.');
    return;
  }
  formDialog(
    'Security settings',
    input('currentPassword', 'Current password', '', 'password', true) +
      input('duressPassword', 'New duress password (optional)', '', 'password') +
      '<label class="checkbox"><input type="checkbox" name="disableDuress">Disable duress password</label><label class="checkbox"><input type="checkbox" name="recovery">Generate / replace recovery code</label><p>A duress password opens an isolated empty notebook. Changing it clears previous fake content. Resetting your password consumes the recovery code and disables duress.</p>',
    async values => {
      await writeQueue;
      const result = await desktopVault.configure({
        currentPassword: values.currentPassword,
        duressPassword: values.duressPassword,
        disableDuress: !!values.disableDuress,
        recovery: !!values.recovery
      });
      if (result.recoveryCode) {
        const dialog = el(
          'dialog',
          `<h2>Save your recovery code</h2><p>This code can recover your encrypted notebook once. Store it securely outside this app.</p><textarea readonly rows="4" aria-label="Recovery code">${esc(result.recoveryCode)}</textarea><button>I've saved it</button>`
        );
        dialog.querySelector('button').onclick = () => dialog.close();
        dialog.onclose = () => dialog.remove();
        dialog.showModal();
      } else toast('Security settings saved');
      return true;
    }
  );
};
$('forgotPassword').onclick = () => {
  if (!window.desktopVault) {
    toast(
      'Restore an encrypted backup using its password. Offline recovery requires prior setup in the desktop app.'
    );
    return;
  }
  formDialog(
    'Recover notebook',
    input('code', 'Recovery code', '', 'password', true) +
      '<p>Use the recovery code generated in Security settings. There is no email account or delivery service in this local app.</p>',
    async values => {
      const request = await desktopVault.requestReset(values.code);
      formDialog(
        'Choose a new password',
        input('password', 'New password', '', 'password', true) +
          input('confirm', 'Confirm password', '', 'password', true) +
          '<p>This request expires in 15 minutes. The recovery code can only be used once.</p>',
        async values => {
          if (values.password !== values.confirm) throw Error('Passwords do not match');
          await desktopVault.reset({ token: request.token, password: values.password });
          location.reload();
          return true;
        }
      );
      return true;
    }
  );
};
