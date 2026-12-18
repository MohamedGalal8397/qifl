// Pure rules for the UI: money, dates, password health, the secret check and splitting a pasted
// accounts file. No DOM here, so the tests load this file in Node.
(function (root) {
  'use strict';

  const CURRENCIES = ['EGP', 'USD', 'EUR', 'SAR', 'AED'];
  const NOTE_TYPES = ['recovery', 'apikey', 'license', 'text'];
  /** Old work notes: they stay readable until they move to Masar (D3). */
  const OLD_NOTE_TYPES = ['query', 'task', 'other'];

  const isDate = s =>
    typeof s === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    !Number.isNaN(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s;

  const localDate = (d = new Date()) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const monthKey = (d = new Date()) => localDate(d).slice(0, 7);

  function addMonths(key, n) {
    let [y, m] = key.split('-').map(Number);
    m += n;
    while (m > 12) {
      m -= 12;
      y++;
    }
    while (m < 1) {
      m += 12;
      y--;
    }
    return `${y}-${String(m).padStart(2, '0')}`;
  }

  const lastDay = key => {
    const [y, m] = key.split('-').map(Number);
    return `${key}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
  };

  /** Each instalment of the obligations in one month, or a whole year. Payments are kept per date. */
  function occurrences(expenses, period, selected) {
    if (!/^\d{4}-\d{2}$/.test(selected || '')) return [];
    const [year, month] = selected.split('-').map(Number),
      start = period === 'year' ? 1 : month,
      end = period === 'year' ? 12 : month,
      result = [];
    for (const e of expenses) {
      const [sy, sm, sd] = e.due.split('-').map(Number);
      for (let m = start; m <= end; m++) {
        const last = new Date(year, m, 0).getDate();
        const date = `${year}-${String(m).padStart(2, '0')}-${String(Math.min(sd, last)).padStart(2, '0')}`;
        if (date < e.due) continue;
        if (e.repeat === 'once' && (year !== sy || m !== sm)) continue;
        if (e.repeat === 'yearly' && m !== sm) continue;
        if (e.endDate && date > e.endDate) continue;
        result.push({ ...e, date, isPaid: !!(e.paid && e.paid[date]) });
      }
    }
    return result.sort((a, b) => a.date.localeCompare(b.date));
  }

  /** Every unpaid instalment before today, from any month (B2). */
  function overdue(expenses, today = localDate()) {
    const rows = [];
    if (!expenses.length) return rows;
    let key = expenses.reduce((first, e) => (e.due < first ? e.due : first), today).slice(0, 7);
    for (let guard = 0; guard < 600 && key <= today.slice(0, 7); guard++) {
      rows.push(...occurrences(expenses, 'month', key).filter(o => !o.isPaid && o.date < today));
      key = addMonths(key, 1);
    }
    return rows.sort((a, b) => a.date.localeCompare(b.date));
  }

  /** Unpaid instalments from today on, up to `days` ahead. */
  function upcoming(expenses, days = 30, today = localDate()) {
    const until = new Date(today + 'T00:00');
    until.setDate(until.getDate() + days);
    const end = localDate(until);
    const rows = [];
    for (let key = today.slice(0, 7); key <= end.slice(0, 7); key = addMonths(key, 1))
      rows.push(...occurrences(expenses, 'month', key).filter(o => !o.isPaid && o.date >= today && o.date <= end));
    return rows.sort((a, b) => a.date.localeCompare(b.date));
  }

  /** Totals per currency, in whole cents so 0.1 + 0.2 stays 0.3. */
  function sum(rows) {
    const out = {};
    for (const e of rows) out[e.currency] = (out[e.currency] || 0) + Math.round(e.amount * 100);
    return Object.fromEntries(Object.entries(out).map(([c, n]) => [c, n / 100]));
  }

  function amount(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
    return new Intl.NumberFormat('en-US', {
      minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
      maximumFractionDigits: 2
    }).format(value);
  }

  function matches(row, query, keys = ['title', 'category', 'note', 'notes', 'description']) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return true;
    return keys.map(k => String(row[k] ?? '')).join(' ').toLowerCase().includes(q);
  }

  /** Money between two dates: what was spent, and the obligations due, paid, pending and overdue. */
  function finance(d, start, end, today = localDate(), category = '') {
    const actual = d.transactions.filter(
      e => e.expenseDate >= start && e.expenseDate <= end && (!category || e.category === category)
    );
    let obligations = [];
    if (isDate(start) && isDate(end) && start <= end) {
      for (let key = start.slice(0, 7), n = 0; key <= end.slice(0, 7) && n < 1200; key = addMonths(key, 1), n++)
        obligations.push(...occurrences(d.expenses, 'month', key));
    }
    obligations = obligations.filter(
      e => e.date >= start && e.date <= end && (!category || e.category === category)
    );
    const categories = {};
    for (const c of new Set(actual.map(e => e.category || '')))
      categories[c] = sum(actual.filter(e => (e.category || '') === c));
    return {
      actual,
      obligations,
      spent: sum(actual),
      required: sum(obligations),
      paid: sum(obligations.filter(e => e.isPaid)),
      pending: sum(obligations.filter(e => !e.isPaid)),
      overdue: sum(obligations.filter(e => !e.isPaid && e.date < today)),
      categories
    };
  }

  /** A rough guide only: length counts for far more than symbols. */
  function strength(password) {
    const p = String(password || '');
    const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter(r => r.test(p)).length;
    if (p.length < 10 || kinds < 2 || new Set(p).size < 5) return 'weak';
    return p.length >= 14 && kinds >= 3 ? 'strong' : 'fair';
  }

  const OLD_DAYS = 365;

  /**
   * Accounts whose password is old, reused or weak (F17). Production passwords are hidden from
   * the UI, so only their age counts.
   */
  function passwordHealth(entries, now = Date.now()) {
    const accounts = entries.filter(e => e.kind === 'credential' && !e.imported);
    const seen = new Map();
    for (const e of accounts) if (e.secret) seen.set(e.secret, (seen.get(e.secret) || 0) + 1);
    const out = new Map();
    for (const e of accounts) {
      const issues = [];
      const changed = Date.parse(e.secretChangedAt || e.createdAt || e.updated || '');
      if (Number.isFinite(changed) && now - changed > OLD_DAYS * 86400000) issues.push('old');
      if (e.secret && seen.get(e.secret) > 1) issues.push('reused');
      if (e.secret && strength(e.secret) === 'weak') issues.push('weak');
      if (issues.length) out.set(e.id, issues);
    }
    return out;
  }

  // ---- The secret check: the same rules as Masar (web/lib/secrets.ts, Secrets.java). ----

  function luhn(digits) {
    let total = 0,
      alt = false;
    for (let i = digits.length - 1; i >= 0; i--) {
      let n = digits.charCodeAt(i) - 48;
      if (alt) {
        n *= 2;
        if (n > 9) n -= 9;
      }
      total += n;
      alt = !alt;
    }
    return total % 10 === 0;
  }

  /** Why the text looks like a secret ("password", "card", "iban" or "key"), or null. */
  function secretReason(text) {
    const t = String(text || '');
    if (/(password|passwd|pass\s*word|كلمة\s*(السر|المرور)|باسورد|باسوورد|الباسورد|pin\s*code|cvv)\s*[:=：]/i.test(t))
      return 'password';
    for (const m of t.matchAll(/(?:\d[ -]?){13,19}/g)) {
      const digits = m[0].replace(/\D/g, '');
      if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) return 'card';
    }
    if (/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}(?:\s?[A-Z0-9]{1,3})?\b/.test(t)) return 'iban';
    if (/\b(sk-(?:ant-)?[A-Za-z0-9_-]{16,}|gsk_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|ghp_[A-Za-z0-9]{30,})\b/.test(t))
      return 'key';
    return null;
  }

  // ---- Splitting a whole accounts file into one account each (SM.5). ----

  const USER = /^\s*(?:user(?:name)?|login|e-?mail|email|يوزر|اليوزر|المستخدم|اسم المستخدم|الايميل|الإيميل)\s*[:=：]\s*(.+)$/i;
  const PASS = /^\s*(?:pass(?:word)?|pwd|passwd|باسورد|الباسورد|كلمة (?:السر|المرور))\s*[:=：]\s*(.+)$/i;
  const URL_LINE = /(https?:\/\/[^\s]+)/i;
  const ENV_WORDS = [
    ['Production', /\b(prod|production)\b|برودكشن/i],
    ['Staging', /\b(stag|staging|uat|pre-?prod)\b/i],
    ['Development', /\b(dev|development|local|test)\b/i]
  ];

  /**
   * Suggests accounts from a pasted file: blocks split by blank lines or by a line that names the
   * next account. Each suggestion needs a password or a user to count; the user confirms each one.
   */
  function splitAccounts(text) {
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    const blocks = [];
    let block = [];
    const flush = () => {
      if (block.some(l => l.trim())) blocks.push(block);
      block = [];
    };
    for (const line of lines) {
      if (!line.trim()) {
        flush();
        continue;
      }
      // A new title line right after a complete account starts the next one.
      const hasPass = block.some(l => PASS.test(l));
      if (hasPass && !USER.test(line) && !PASS.test(line) && !URL_LINE.test(line)) flush();
      block.push(line);
    }
    flush();
    const out = [];
    for (const b of blocks) {
      let username = '',
        secret = '',
        url = '';
      const rest = [];
      for (const line of b) {
        const u = line.match(USER),
          p = line.match(PASS),
          link = line.match(URL_LINE);
        if (p && !secret) secret = p[1].trim();
        else if (u && !username) username = u[1].trim();
        else if (link && !url) {
          url = link[1].replace(/[),.;]+$/, '');
          const other = line.replace(link[1], '').replace(/^[\s:\-–|]+|[\s:\-–|]+$/g, '');
          if (other) rest.push(other);
        } else rest.push(line.trim());
      }
      if (!secret && !username) continue;
      const title = (rest.shift() || (url ? hostOf(url) : '') || username).slice(0, 160);
      const all = b.join(' ');
      const environment = (ENV_WORDS.find(([, r]) => r.test(all)) || ['Personal'])[0];
      out.push({ title, username, secret, url, environment, body: rest.join('\n') });
    }
    return out;
  }

  function hostOf(url) {
    try {
      return new URL(url).host;
    } catch {
      return '';
    }
  }

  function safeUrl(url) {
    try {
      const u = new URL(url);
      return ['https:', 'http:'].includes(u.protocol) ? u.href : '';
    } catch {
      return '';
    }
  }

  /** The work parts still in the vault that belong in Masar (D3). */
  function movedParts(d) {
    const e = d.entries || [];
    return {
      links: e.filter(x => x.kind === 'link').length,
      meetings: e.filter(x => x.kind === 'meeting').length,
      tasks: e.filter(x => x.kind === 'note' && x.noteType === 'task').length,
      queries: e.filter(x => x.kind === 'note' && x.noteType === 'query').length,
      deployments: (d.deployments || []).length,
      scratchpads: (d.scratchpads || []).filter(s => String(s.body || '').trim()).length
    };
  }

  const hasMoved = d => Object.values(movedParts(d)).some(n => n > 0);

  const api = {
    CURRENCIES,
    NOTE_TYPES,
    OLD_NOTE_TYPES,
    isDate,
    localDate,
    monthKey,
    addMonths,
    lastDay,
    occurrences,
    overdue,
    upcoming,
    sum,
    amount,
    matches,
    finance,
    strength,
    passwordHealth,
    secretReason,
    splitAccounts,
    hostOf,
    safeUrl,
    movedParts,
    hasMoved
  };
  if (typeof module !== 'undefined') module.exports = api;
  else root.QiflModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
