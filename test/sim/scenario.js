import * as service from '../../src/service.js';
import { onIssueUpdated, onSchedule } from '../../src/triggers.js';
import * as actions from '../../src/actions.js';
import { handler } from '../../src/resolvers.js';
import { addDays, todayIso, formatDate } from '../../src/engine/dates.js';
import assert from 'node:assert/strict';

const J = globalThis.__jira; const t = todayIso();
const add = (i) => J.issues.set(i.key, { id: J.nextId++, status: 'In Progress', cat: 'indeterminate', type: 'Story', ...i });
add({ key: 'SUP-1', summary: 'Acme asks for bulk export', type: 'Task', status: 'Waiting for support', cat: 'indeterminate' });
add({ key: 'PLAT-1', summary: 'Bulk export epic', type: 'Epic' });
add({ key: 'PLAT-2', summary: 'Export API', parent: 'PLAT-1', sprint: { name: 'Sprint 14', state: 'active', endDate: addDays(t, 5) + 'T10:00:00Z' } });
add({ key: 'PLAT-3', summary: 'Export UI', parent: 'PLAT-1', sprint: { name: 'Sprint 14', state: 'active', endDate: addDays(t, 5) + 'T10:00:00Z' } });
add({ key: 'OTHER-9', summary: 'Unrelated', type: 'Task' });

// 1. Log a promise through the resolver (as the UI would)
const created = await handler.createPromise({ payload: { customer: 'Acme Logistics', commitment: 'Bulk CSV export', dueDate: addDays(t, 10), deliveringIssueKey: 'plat-1' }, context: { accountId: 'am-1', extension: { issue: { key: 'SUP-1' } } } });
assert.equal(created.ok, true, created.error);
const p = created.data;
console.log('1. logged:', p.customer, p.status, '|', p.evaluation.reasons[0]);
assert.equal(p.status, 'ON_TRACK'); assert.equal(p.sourceIssueKey, 'SUP-1'); assert.equal(p.ownerAccountId, 'am-1');

// customer name normalised to existing spelling
const p2 = await service.createPromise({ customer: 'acme logistics', commitment: 'Webhook retries', dueDate: addDays(t, 30), deliveringIssueKey: 'PLAT-2', sourceIssueKey: 'SUP-1' }, 'am-1');
assert.equal(p2.customer, 'Acme Logistics');

// 2. Unrelated issue change: no Jira calls beyond the parent lookup
const before = J.calls;
await onIssueUpdated({ issue: { key: 'OTHER-9', fields: {} }, atlassianId: 'x', changelog: { items: [] } });
console.log('2. unrelated change cost', J.calls - before, 'Jira call(s), comments:', J.comments.length);
assert.equal(J.comments.length, 0);

// 3. Engineer moves PLAT-3 into Sprint 15 -> epic promise at risk
J.issues.get('PLAT-3').sprint = { name: 'Sprint 15', state: 'future', endDate: addDays(t, 19) + 'T10:00:00Z' };
await onIssueUpdated({ issue: { key: 'PLAT-3', fields: { parent: { key: 'PLAT-1' } } }, atlassianId: 'eng-7', changelog: { items: [{ field: 'Sprint', fromString: 'Sprint 14', toString: 'Sprint 15' }] } });
const after = (await handler.getIssueView({ payload: { issueKey: 'SUP-1' }, context: {} })).data;
const risky = after.madeHere.find((x) => x.id === p.id);
console.log('3. after sprint move:', risky.status, '|', risky.evaluation.reasons[0]);
assert.equal(risky.status, 'AT_RISK');
assert.equal(risky.history[0].change, 'Sprint: Sprint 14 → Sprint 15');
assert.equal(risky.history[0].by, 'eng-7');
console.log('   comments posted on:', J.comments.map((c) => c.key).join(', '));
assert.deepEqual(J.comments.map((c) => c.key).sort(), ['PLAT-1', 'SUP-1']);
const supComment = J.comments.find((c) => c.key === 'SUP-1');
assert.deepEqual(supComment.body.properties, [{ key: 'sd.public.comment', value: { internal: true } }]);
const flat = JSON.stringify(supComment.body.body);
assert.ok(flat.includes('"id":"am-1"') && flat.includes('at risk'));
console.log('   SUP-1 comment is internal and @mentions the owner ✓');

// 4. Re-running the hourly check doesn't re-alert
const n = J.comments.length; await onSchedule(); assert.equal(J.comments.length, n);
console.log('4. hourly check: no duplicate alerts ✓');

// 5. Story view shows promise via parent
const storyView = (await handler.getIssueView({ payload: { issueKey: 'PLAT-3' }, context: {} })).data;
assert.equal(storyView.viaParent.length, 1); assert.equal(storyView.parentKey, 'PLAT-1');
console.log('5. PLAT-3 shows it is part of PLAT-1 carrying', storyView.viaParent.length, 'promise ✓');

// 6. Rovo actions
const risks = await actions.getPromiseRisks({ withinDays: 14 });
console.log('6. agent risks:', risks.count, '→', risks.promises.map((r) => `${r.customer}: ${r.status} (${r.forecast})`).join('; '));
assert.equal(risks.count, 1);
const list = await actions.listPromises({ customer: 'acme' });
assert.equal(list.count, 2);
const viaIssue = await actions.getIssuePromises({ context: { jira: { issueKey: 'PLAT-3' } } });
assert.equal(viaIssue.promisesCarriedByParent.promises.length, 1);
const bad = await actions.logPromise({ customer: 'Zimtel', commitment: 'x', dueDate: '2026-13-45', deliveringIssueKey: 'PLAT-2' });
assert.ok(bad.error); console.log('   invalid log-promise rejected:', bad.error);
const rel = await actions.getCustomerReliability({});
console.log('   reliability:', JSON.stringify(rel.customers[0]));

// 7. Delivered: all stories done, epic done -> KEPT
for (const k of ['PLAT-1', 'PLAT-2', 'PLAT-3']) Object.assign(J.issues.get(k), { status: 'Done', cat: 'done', resolutiondate: new Date().toISOString() });
for (const k of ['PLAT-2', 'PLAT-3', 'PLAT-1']) await onIssueUpdated({ issue: { key: k, fields: k === 'PLAT-1' ? {} : { parent: { key: 'PLAT-1' } } }, atlassianId: 'eng-7', changelog: { items: [{ field: 'status', fromString: 'In Progress', toString: 'Done' }] } });
const kept = await service.ledger();
console.log('7. ledger after delivery:', kept.promises.map((x) => `${x.commitment}=${x.status}`).join(', '), '| reliability', kept.summary.reliability + '%');
assert.ok(kept.promises.every((x) => x.status === 'KEPT'));

// 8. Sample data for judges, including a project without Due date on its create screen
const seeded = await handler.loadSampleData({ payload: { projectKey: 'demo' }, context: { accountId: 'judge' } });
assert.equal(seeded.ok, true, seeded.error);
console.log('8. sample data:', seeded.data.created.map((c) => `${c.issueKey} ${c.customer} ${c.status}`).join(' | '));
assert.deepEqual(seeded.data.created.map((c) => c.status), ['ON_TRACK', 'AT_RISK', 'BROKEN', 'KEPT']);
J.rejectDueDate = true;
const seeded2 = await handler.loadSampleData({ payload: { projectKey: 'NODUE' }, context: { accountId: 'judge' } });
console.log('   no-due-date project:', seeded2.data.created.map((c) => c.status).join(', '), '| warnings:', seeded2.data.warnings.length);
const removed = await handler.removeSampleData({ payload: {}, context: {} });
console.log('   removed sample promises:', removed.data.removed);
assert.equal(removed.data.removed, 8);
const final = await service.ledger();
assert.equal(final.promises.length, 2);

// 8b. Renegotiate: the original date is kept once, history records it, and the agent action finds it by customer
J.issues.get('OTHER-9').duedate = addDays(t, 20);
const p3 = await service.createPromise({ customer: 'Zimtel', commitment: 'Settlement report', dueDate: addDays(t, 10), deliveringIssueKey: 'OTHER-9', sourceIssueKey: 'SUP-1' }, 'am-1');
assert.equal(p3.status, 'AT_RISK');
const r1 = await handler.renegotiatePromise({ payload: { id: p3.id, newDueDate: addDays(t, 25), note: 'Agreed on a call' }, context: { accountId: 'am-1' } });
assert.equal(r1.ok, true, r1.error);
assert.equal(r1.data.originalDueDate, addDays(t, 10));
assert.equal(r1.data.status, 'ON_TRACK');
assert.equal(r1.data.history.find((h) => h.type === 'renegotiated').note, 'Agreed on a call');
const r2 = await actions.renegotiatePromise({ customer: 'zimtel', newDueDate: addDays(t, 30) }, { principal: { accountId: 'am-1' } });
assert.equal(r2.renegotiated, true, r2.error);
assert.equal(r2.originallyPromised, formatDate(addDays(t, 10))); // unchanged after a second renegotiation
console.log('8b. renegotiated:', r2.originallyPromised, '→', r2.nowPromised, '|', r1.data.status);
const badDate = await handler.renegotiatePromise({ payload: { id: p3.id, newDueDate: 'soon' }, context: { accountId: 'am-1' } });
assert.equal(badDate.ok, false);
await service.withdraw(p3.id, 'am-1');

// 8d. Due-soon reminder: once per day, even when on track
add({ key: 'PLAT-7', summary: 'Small fix', type: 'Task', duedate: addDays(t, 1) });
const p4 = await service.createPromise({ customer: 'Kalahari Bank', commitment: 'Small fix', dueDate: addDays(t, 2), deliveringIssueKey: 'PLAT-7', sourceIssueKey: 'SUP-1' }, 'am-1');
assert.equal(p4.status, 'ON_TRACK');
const c0 = J.comments.length;
const n1 = await service.nudgeDueSoon();
const n2 = await service.nudgeDueSoon();
console.log('8d. due-soon reminders: first run', n1, '| same day again', n2, '| comments', J.comments.length - c0);
assert.equal(n2, 0);
assert.ok(n1 >= 1);
assert.equal(J.comments.length - c0, n1);
await service.withdraw(p4.id, 'am-1');

// 8e. Change descriptions never leak Object.prototype.toString
const { describeChange } = await import('../../src/notify.js');
const d1 = describeChange({ items: [{ field: 'Sprint', from: '5206', to: '5207' }] });
const d2 = describeChange({ items: [{ field: 'Sprint', fromString: 'Sprint 14', toString: 'Sprint 15' }] });
const d3 = describeChange({ items: [{ field: 'duedate', fromString: '2026-12-29 00:00:00.0', toString: '2027-01-19 00:00:00.0' }] });
const d4 = describeChange({ items: [{ field: 'Sprint' }] });
console.log('8e. change text:', d1, '|', d2, '|', d3, '|', d4);
for (const d of [d1, d2, d3, d4]) assert.ok(d && !/function|native code/.test(d));
assert.equal(d2, 'Sprint: Sprint 14 → Sprint 15');
assert.equal(d1, 'Sprint changed');

// 8c. Collapsed panel status: worst first, counted
const { panelStatus } = await import('../../src/panelStatus.js');
const ps = await panelStatus({ extension: { issue: { key: 'SUP-1' } } });
console.log('8c. collapsed panel on SUP-1:', JSON.stringify(ps.status?.value || null));
assert.ok(ps.status?.value?.label);
assert.deepEqual(await panelStatus({ extension: { issue: { key: 'OTHER-404' } } }), {});

// 9. Withdraw + errors
const w = await handler.withdrawPromise({ payload: { id: p2.id }, context: { accountId: 'am-1' } });
assert.equal(w.data.status, 'WITHDRAWN');
const missing = await handler.createPromise({ payload: { customer: 'X', commitment: 'y', dueDate: t, deliveringIssueKey: 'NOPE-1' }, context: { accountId: 'a', extension: { issue: { key: 'SUP-1' } } } });
console.log('9. withdraw ok; missing issue →', missing.error);
assert.equal(missing.ok, false);
console.log('\nALL SCENARIO CHECKS PASSED');
