(function (root) {
  'use strict';
  const clone = x => JSON.parse(JSON.stringify(x));
  const date = s =>
    typeof s === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    !Number.isNaN(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s;
  const time = s => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
  function migrate(d) {
    d.settings ??= { defaultPrivacyMode: 'OFF' };
    for (const k of [
      'scratchpads',
      'scratchFolders',
      'noteFolders',
      'transactions',
      'deployments',
      'audit',
      'queryVersions'
    ])
      if (d[k] === undefined) d[k] = [];
    for (const e of d.entries)
      if (e.kind === 'meeting') {
        e.meetingFrequency ??= 'ONCE';
        e.meetingTime ??= (e.date || '').slice(11, 16);
        e.meetingDate ??= (e.date || '').slice(0, 10);
        e.meetingStatus ??= 'PROCESSING';
      }
    d.schemaVersion = 2;
    return d;
  }
  function validate(d) {
    migrate(d);
    if (!d.settings || !['OFF', 'SELECTIVE_BLUR', 'REVERSE_REVEAL'].includes(d.settings.defaultPrivacyMode))
      throw Error('Invalid privacy preference');
    for (const k of [
      'entries',
      'expenses',
      'scratchpads',
      'scratchFolders',
      'noteFolders',
      'transactions',
      'deployments',
      'audit',
      'queryVersions'
    ]) {
      if (!Array.isArray(d[k]) || d[k].length > 100000) throw Error('Invalid collection');
      const ids = new Set();
      for (const e of d[k]) {
        if (!e || typeof e.id !== 'string' || ids.has(e.id)) throw Error('Invalid or duplicate identifier');
        ids.add(e.id);
      }
    }
    for (const e of d.transactions) {
      if (
        !e.title?.trim() ||
        !Number.isFinite(e.amount) ||
        e.amount <= 0 ||
        e.amount > 1e12 ||
        Math.abs(e.amount * 100 - Math.round(e.amount * 100)) > 0.001 ||
        !date(e.expenseDate) ||
        !['EGP', 'USD', 'EUR', 'SAR', 'AED'].includes(e.currency)
      )
        throw Error('Invalid expense');
    }
    for (const e of d.entries)
      if (
        typeof e.title !== 'string' ||
        typeof e.body !== 'string' ||
        !['link', 'credential', 'meeting', 'note', 'query', 'task', 'social'].includes(e.kind)
      )
        throw Error('Invalid entry');
    for (const e of d.expenses)
      if (
        typeof e.title !== 'string' ||
        !Number.isFinite(e.amount) ||
        e.amount <= 0 ||
        !date(e.due) ||
        !['once', 'monthly', 'yearly'].includes(e.repeat) ||
        !e.paid ||
        typeof e.paid !== 'object' ||
        Array.isArray(e.paid)
      )
        throw Error('Invalid obligation');
    for (const e of d.scratchpads)
      if (typeof e.body !== 'string' || (e.folderId && !d.scratchFolders.some(f => f.id === e.folderId)))
        throw Error('Invalid scratchpad');
    for (const k of ['scratchFolders', 'noteFolders'])
      for (const f of d[k])
        if (typeof f.title !== 'string' || !f.title.trim()) throw Error('Folder name is required');
    for (const e of d.deployments)
      if (
        !e.moduleName?.trim() ||
        !e.branchName?.trim() ||
        !['Development', 'Staging', 'Production'].includes(e.environment) ||
        !date(e.deploymentDate) ||
        (e.deploymentTime && !time(e.deploymentTime)) ||
        !['DEPLOYED', 'IN_PROGRESS', 'FAILED', 'ROLLED_BACK'].includes(e.status)
      )
        throw Error('Invalid deployment');
  }
  function meeting(e) {
    if (
      !['DAILY', 'ONCE'].includes(e.meetingFrequency) ||
      !time(e.meetingTime) ||
      (e.meetingFrequency === 'ONCE' && !date(e.meetingDate)) ||
      !['PROCESSING', 'COMPLETED', 'CANCELLED'].includes(e.meetingStatus)
    )
      throw Error('Enter a valid meeting date and time');
    return e;
  }
  const tracked = [
    'entries',
    'expenses',
    'scratchpads',
    'scratchFolders',
    'noteFolders',
    'transactions',
    'deployments'
  ];
  function track(before, after, id, now, action = 'UPDATE') {
    migrate(before);
    migrate(after);
    after.audit = clone(before.audit);
    after.queryVersions = clone(before.queryVersions);
    for (const collection of tracked) {
      const a = new Map(before[collection].map(e => [e.id, e])),
        b = new Map(after[collection].map(e => [e.id, e]));
      for (const eid of new Set([...a.keys(), ...b.keys()])) {
        const old = a.get(eid),
          next = b.get(eid);
        if (JSON.stringify(old) === JSON.stringify(next)) continue;
        const fields = [...new Set([...Object.keys(old || {}), ...Object.keys(next || {})])].filter(
          k => JSON.stringify(old?.[k]) !== JSON.stringify(next?.[k])
        );
        if (
          collection === 'entries' &&
          next?.kind === 'meeting' &&
          !(next.imported && !next.meetingTime && !next.meetingDate) &&
          (!old ||
            ['meetingFrequency', 'meetingTime', 'meetingDate', 'meetingStatus'].some(k => old[k] !== next[k]))
        )
          meeting(next);
        after.audit.push({
          id: id(),
          entityType: collection,
          entityId: eid,
          action: !old
            ? 'CREATE'
            : !next
              ? 'DELETE'
              : next.restoredFromVersion &&
                  (next.restoredFromVersion !== old.restoredFromVersion ||
                    next.restorationId !== old.restorationId)
                ? 'RESTORE'
                : action,
          timestamp: now,
          userId: 'local',
          metadata: {
            fields: fields.filter(
              k => !['secret', 'body', 'username', 'url', 'title', 'note', 'notes'].includes(k)
            ),
            sensitiveFieldsChanged: fields.some(k => ['secret', 'body', 'username', 'url'].includes(k))
          }
        });
        if (
          collection === 'entries' &&
          ((old?.kind === 'note' && old.noteType === 'query') ||
            (next?.kind === 'note' && next.noteType === 'query'))
        ) {
          const history = after.queryVersions.filter(v => v.entityId === eid);
          let version = Math.max(0, ...history.map(v => v.version));
          const snapshot = e => ({
            title: e.title,
            body: e.body,
            noteType: e.noteType,
            kind: e.kind,
            folderId: e.folderId || ''
          });
          if (old && !history.length)
            after.queryVersions.push({
              id: id(),
              entityId: eid,
              version: ++version,
              timestamp: old.updated || now,
              snapshot: snapshot(old)
            });
          if (next)
            after.queryVersions.push({
              id: id(),
              entityId: eid,
              version: ++version,
              timestamp: now,
              snapshot: snapshot(next)
            });
        }
      }
    }
    return after;
  }
  function sum(rows) {
    const out = {};
    for (const e of rows) out[e.currency] = (out[e.currency] || 0) + Math.round(e.amount * 100);
    return Object.fromEntries(Object.entries(out).map(([c, n]) => [c, n / 100]));
  }
  function amount(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw Error('Invalid amount');
    return new Intl.NumberFormat('en-US', {
      useGrouping: true,
      minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
      maximumFractionDigits: 2
    }).format(value);
  }
  function expenseMatches(row, query) {
    return ['title', 'description', 'category', 'note', 'notes']
      .map(k => String(row[k] ?? ''))
      .join(' ')
      .toLowerCase()
      .includes(
        String(query || '')
          .trim()
          .toLowerCase()
      );
  }
  function scratchState(d) {
    return clone({
      scratchpads: d.scratchpads,
      scratchFolders: d.scratchFolders,
      noteFolders: d.noteFolders,
      settings: d.settings
    });
  }
  function scratchChange(d, request, id, now) {
    migrate(d);
    const { action } = request;
    if (action === 'create')
      d.scratchpads.push({
        id: id(),
        body: '',
        folderId: request.folderId || '',
        createdAt: now,
        updated: now,
        revision: 0
      });
    else if (action === 'save') {
      const entry = d.scratchpads.find(e => e.id === request.id);
      if (!entry) throw Error('This scratchpad no longer exists. Your draft has been kept.');
      if ((entry.revision || 0) !== request.revision)
        throw Error('This scratchpad changed in another window. Copy your draft, then reload it.');
      if (typeof request.body !== 'string' || request.body.length > 2000000)
        throw Error('Scratchpad is too large');
      Object.assign(entry, {
        body: request.body,
        folderId: request.folderId || '',
        updated: now,
        revision: (entry.revision || 0) + 1
      });
    } else if (action === 'clear') {
      if (!Array.isArray(request.ids)) throw Error('Select entries to clear');
      d.scratchpads = d.scratchpads.filter(e => !request.ids.includes(e.id));
    } else if (action === 'folderCreate' || action === 'folderRename' || action === 'noteFolderCreate') {
      if (typeof request.title !== 'string' || !request.title.trim() || request.title.length > 160)
        throw Error('Enter a folder name (up to 160 characters)');
      if (action === 'folderRename') {
        const f = d.scratchFolders.find(f => f.id === request.id);
        if (!f) throw Error('Folder not found');
        f.title = request.title.trim();
      } else
        d[action === 'noteFolderCreate' ? 'noteFolders' : 'scratchFolders'].push({
          id: id(),
          title: request.title.trim()
        });
    } else if (action === 'folderDelete') {
      d.scratchFolders = d.scratchFolders.filter(f => f.id !== request.id);
      d.scratchpads
        .filter(e => e.folderId === request.id)
        .forEach(e => {
          e.folderId = '';
          e.updated = now;
          e.revision = (e.revision || 0) + 1;
        });
    } else if (action === 'convert') {
      const e = d.scratchpads.find(e => e.id === request.id);
      if (!e || typeof request.title !== 'string' || !request.title.trim()) throw Error('Enter a note title');
      if (request.folderId && !d.noteFolders.some(f => f.id === request.folderId))
        throw Error('Destination folder not found');
      d.entries.push({
        id: id(),
        kind: 'note',
        noteType: 'other',
        title: request.title.trim(),
        body: e.body,
        folderId: request.folderId || '',
        environment: '',
        favorite: false,
        updated: now,
        createdAt: e.createdAt,
        convertedFrom: e.id,
        url: '',
        username: '',
        secret: '',
        date: ''
      });
      d.scratchpads = d.scratchpads.filter(x => x.id !== e.id);
    } else if (action === 'privacy') d.settings.defaultPrivacyMode = request.mode;
    else throw Error('Unknown scratchpad action');
    validate(d);
    return scratchState(d);
  }
  // Merge a stale renderer snapshot without overwriting changes made by a scratchpad window.
  function merge(base, incoming, current) {
    const result = clone(current);
    for (const k of tracked) {
      const old = new Map(base[k].map(e => [e.id, e])),
        next = new Map(incoming[k].map(e => [e.id, e])),
        latest = new Map(current[k].map(e => [e.id, e]));
      for (const id of new Set([...old.keys(), ...next.keys()])) {
        if (JSON.stringify(old.get(id)) === JSON.stringify(next.get(id))) continue;
        if (JSON.stringify(old.get(id)) !== JSON.stringify(latest.get(id)))
          throw Error('This record changed in another window. Reload and try again.');
        if (next.has(id)) latest.set(id, clone(next.get(id)));
        else latest.delete(id);
      }
      result[k] = [...latest.values()];
    }
    for (const k of Object.keys(incoming))
      if (
        ![...tracked, 'audit', 'queryVersions', '_revision'].includes(k) &&
        JSON.stringify(incoming[k]) !== JSON.stringify(base[k])
      )
        result[k] = clone(incoming[k]);
    return result;
  }
  function finance(d, start, end, occurrences, today, category = '') {
    const actual = d.transactions.filter(
      e => e.expenseDate >= start && e.expenseDate <= end && (!category || e.category === category)
    );
    let obligations = [];
    if (date(start) && date(end) && start <= end) {
      let cursor = start.slice(0, 7);
      for (let n = 0; cursor <= end.slice(0, 7) && n < 1200; n++) {
        obligations.push(...occurrences(d.expenses, 'month', cursor));
        let [y, m] = cursor.split('-').map(Number);
        if (++m === 13) {
          y++;
          m = 1;
        }
        cursor = `${y}-${String(m).padStart(2, '0')}`;
      }
    }
    obligations = obligations.filter(
      e => e.date >= start && e.date <= end && (!category || e.category === category)
    );
    return {
      actual,
      obligations,
      spent: sum(actual),
      required: sum(obligations),
      paid: sum(obligations.filter(e => e.isPaid)),
      pending: sum(obligations.filter(e => !e.isPaid)),
      overdue: sum(obligations.filter(e => !e.isPaid && e.date < today)),
      categories: Object.fromEntries(
        [...new Set(actual.map(e => e.category))].map(c => [c, sum(actual.filter(e => e.category === c))])
      )
    };
  }
  function deployments(rows, filters = {}) {
    return rows
      .filter(
        e =>
          (!filters.environment || e.environment === filters.environment) &&
          (!filters.module || e.moduleName.toLowerCase().includes(filters.module.toLowerCase())) &&
          (!filters.branch || e.branchName.toLowerCase().includes(filters.branch.toLowerCase())) &&
          (!filters.start || e.deploymentDate >= filters.start) &&
          (!filters.end || e.deploymentDate <= filters.end) &&
          (!filters.search || Object.values(e).join(' ').toLowerCase().includes(filters.search.toLowerCase()))
      )
      .sort(
        (a, b) =>
          (b.deploymentDate + (b.deploymentTime || '')).localeCompare(
            a.deploymentDate + (a.deploymentTime || '')
          ) || b.createdAt.localeCompare(a.createdAt)
      );
  }
  const api = {
    migrate,
    validate,
    meeting,
    track,
    sum,
    finance,
    deployments,
    date,
    time,
    amount,
    expenseMatches,
    scratchState,
    scratchChange,
    merge
  };
  if (typeof module !== 'undefined') module.exports = api;
  else root.VaultFeatures = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
