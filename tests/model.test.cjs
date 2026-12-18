// Unit tests for model.js: money, dates, password health, the secret check and splitting.
const assert = require('node:assert/strict');
const M = require('../model.js');

// Recurrence and month ends: each instalment is paid on its own.
const rent = { id: '1', title: 'Rent', amount: 100, currency: 'EGP', due: '2026-01-31', repeat: 'monthly', paid: { '2026-02-28': '2026-02-20' } };
const year = M.occurrences([rent], 'year', '2026-09');
assert.equal(year.length, 12);
assert.equal(year[1].date, '2026-02-28');
assert.equal(year[1].isPaid, true);
assert.equal(year[2].isPaid, false);
assert.equal(year[3].date, '2026-04-30');
assert.equal(M.occurrences([{ ...rent, due: '2026-09-14' }], 'year', '2026-01').length, 4);
assert.equal(M.occurrences([{ ...rent, repeat: 'once' }], 'year', '2027-01').length, 0);
assert.equal(M.occurrences([{ ...rent, repeat: 'once' }], 'year', '2026-01').length, 1);
assert.equal(M.occurrences([{ ...rent, due: '2024-02-29', repeat: 'yearly' }], 'year', '2025-05')[0].date, '2025-02-28');
assert.equal(M.occurrences([{ ...rent, endDate: '2026-03-15' }], 'year', '2026-01').length, 2);
assert.equal(M.occurrences([rent], 'month', '').length, 0);

// Overdue counts every month, not only the one on screen (B2).
const late = M.overdue([{ ...rent, due: '2026-10-05', paid: {} }], '2026-12-18');
assert.deepEqual(late.map(o => o.date), ['2026-10-05', '2026-11-05', '2026-12-05']);
assert.deepEqual(M.upcoming([{ ...rent, due: '2026-10-25', paid: {} }], 14, '2026-12-18').map(o => o.date), ['2026-12-25']);

// Money stays exact per currency.
const d = {
  transactions: [
    { id: 'a', title: 'Food', amount: 0.1, currency: 'EGP', category: 'Food', expenseDate: '2026-09-02' },
    { id: 'b', title: 'Food', amount: 0.2, currency: 'EGP', category: 'Food', expenseDate: '2026-09-03' },
    { id: 'c', title: 'Other', amount: 20, currency: 'USD', category: 'Other', expenseDate: '2026-08-01' }
  ],
  expenses: [
    { id: 'bill', title: 'Bill', amount: 100, currency: 'EGP', category: 'Bills', due: '2026-09-01', repeat: 'monthly', paid: {} },
    { id: 'paid', title: 'Paid', amount: 50, currency: 'EGP', category: 'Bills', due: '2026-09-10', repeat: 'once', paid: { '2026-09-10': 'x' } }
  ]
};
const r = M.finance(d, '2026-09-01', '2026-09-30', '2026-09-15');
assert.deepEqual(r.spent, { EGP: 0.3 });
assert.deepEqual(r.required, { EGP: 150 });
assert.deepEqual(r.paid, { EGP: 50 });
assert.deepEqual(r.pending, { EGP: 100 });
assert.deepEqual(r.overdue, { EGP: 100 });
assert.deepEqual(r.categories.Food, { EGP: 0.3 });
assert.equal(M.finance(d, '2026-09-01', '2026-09-30', '2026-09-15', 'Food').obligations.length, 0);
assert.equal(M.amount(1234.5), '1,234.50');
assert.equal(M.amount(1000), '1,000');
assert.equal(M.addMonths('2026-12', 1), '2027-01');
assert.equal(M.addMonths('2026-01', -1), '2025-12');
assert.equal(M.lastDay('2028-02'), '2028-02-29');

// Password health: old, reused and weak (F17).
const now = Date.parse('2026-12-18T00:00:00Z');
const health = M.passwordHealth(
  [
    { id: 'a', kind: 'credential', secret: 'same-Password-123', createdAt: '2026-12-01T00:00:00Z' },
    { id: 'b', kind: 'credential', secret: 'same-Password-123', createdAt: '2026-12-01T00:00:00Z' },
    { id: 'c', kind: 'credential', secret: 'abc', createdAt: '2026-12-01T00:00:00Z' },
    { id: 'o', kind: 'credential', secret: 'A-much-Longer-pass-9', secretChangedAt: '2024-01-01T00:00:00Z' },
    { id: 'ok', kind: 'credential', secret: 'Fine-and-Long-Pass-77', createdAt: '2026-12-01T00:00:00Z' }
  ],
  now
);
assert.deepEqual(health.get('a'), ['reused']);
assert.deepEqual(health.get('c'), ['weak']);
assert.deepEqual(health.get('o'), ['old']);
assert.equal(health.has('ok'), false);
assert.equal(M.strength('Fine-and-Long-Pass-77'), 'strong');

// The secret check matches Masar's.
assert.equal(M.secretReason('db password: hunter2'), 'password');
assert.equal(M.secretReason('كلمة السر : 1234'), 'password');
assert.equal(M.secretReason('4111 1111 1111 1111'), 'card');
assert.equal(M.secretReason('sk-ant-abcdefghijklmnop1234'), 'key');
assert.equal(M.secretReason('https://dev.example.com'), null);
assert.equal(M.secretReason('change the password of the bank'), null);

// Splitting an accounts file: five accounts become five suggestions (SM.5).
const file = [
  'Settlement dev',
  'https://dev.settle.example.com/login',
  'user: admin',
  'password: one-1',
  '',
  'Settlement UAT https://uat.settle.example.com',
  'username: tester',
  'pass: two-2',
  'Gmail',
  'email: me@example.com',
  'password: three-3',
  '',
  'Prod DB',
  'user=root',
  'pwd=four-4',
  '',
  'just a note line',
  '',
  'vault',
  'كلمة السر: خمسة-5'
].join('\n');
const split = M.splitAccounts(file);
assert.equal(split.length, 5);
assert.deepEqual(
  split.map(a => [a.title, a.username, a.secret]),
  [
    ['Settlement dev', 'admin', 'one-1'],
    ['Settlement UAT', 'tester', 'two-2'],
    ['Gmail', 'me@example.com', 'three-3'],
    ['Prod DB', 'root', 'four-4'],
    ['vault', '', 'خمسة-5']
  ]
);
assert.equal(split[0].url, 'https://dev.settle.example.com/login');
assert.equal(split[0].environment, 'Development');
assert.equal(split[1].environment, 'Staging');
assert.equal(split[3].environment, 'Production');

// What still has to move to Masar.
assert.equal(M.hasMoved({ entries: [{ kind: 'credential' }], deployments: [], scratchpads: [{ body: ' ' }] }), false);
assert.deepEqual(M.movedParts({ entries: [{ kind: 'link' }, { kind: 'note', noteType: 'task' }], deployments: [{}], scratchpads: [] }), {
  links: 1,
  meetings: 0,
  tasks: 1,
  queries: 0,
  deployments: 1,
  scratchpads: 0
});
assert.equal(M.safeUrl('javascript:alert(1)'), '');

console.log('PASS: model (money, overdue, health, secrets, split, move)');
