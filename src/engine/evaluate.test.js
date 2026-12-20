import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePromise, forecastWork, shouldAlert, summarise, byCustomer, STATUS } from './evaluate.js';
import { addDays, daysBetween, plural, isValidIsoDate } from './dates.js';

const TODAY = '2026-03-01';
const promise = (overrides = {}) => ({ id: 'p1', customer: 'Acme', dueDate: '2026-03-15', deliveringIssueKey: 'PLAT-1', ...overrides });
const work = (overrides = {}) => ({
  key: 'PLAT-1',
  statusName: 'In Progress',
  statusCategory: 'indeterminate',
  resolutionDate: null,
  dueDate: null,
  fixVersions: [],
  sprint: null,
  flagged: false,
  ...overrides,
});
const run = (p, w, options) => evaluatePromise({ promise: p, work: w, today: TODAY, options });

test('dates: daysBetween, addDays and plural', () => {
  assert.equal(daysBetween('2026-03-01', '2026-03-15'), 14);
  assert.equal(addDays('2026-02-27', 3), '2026-03-02');
  assert.equal(plural(1, 'day'), '1 day');
  assert.equal(plural(3, 'day'), '3 days');
  assert.equal(plural(2, 'story'), '2 stories');
  assert.equal(isValidIsoDate('2026-02-28'), true);
  assert.equal(isValidIsoDate('2026-02-30'), false);
  assert.equal(isValidIsoDate('2026-13-45'), false);
  assert.equal(isValidIsoDate('1 March'), false);
});

test('delivered before the promise date is KEPT', () => {
  const r = run(promise(), work({ statusCategory: 'done', statusName: 'Done', resolutionDate: '2026-03-10T09:00:00.000+0200' }));
  assert.equal(r.status, STATUS.KEPT);
  assert.equal(r.slackDays, 5);
  assert.match(r.reasons[0], /5 days before/);
});

test('delivered after the promise date is KEPT_LATE', () => {
  const r = run(promise({ dueDate: '2026-02-20' }), work({ statusCategory: 'done', resolutionDate: '2026-02-25T10:00:00.000Z' }));
  assert.equal(r.status, STATUS.KEPT_LATE);
  assert.match(r.reasons[0], /5 days after/);
});

test('past the promise date and not delivered is BROKEN', () => {
  const r = run(promise({ dueDate: '2026-02-26' }), work({ sprint: { name: 'Sprint 14', state: 'active', endDate: '2026-03-05T12:00:00.000Z' } }));
  assert.equal(r.status, STATUS.BROKEN);
  assert.match(r.reasons[0], /3 days overdue/);
  assert.match(r.reasons[1], /Sprint 14/);
});

test('due today and not delivered is not yet broken', () => {
  const r = run(promise({ dueDate: TODAY }), work({ sprint: { name: 'S', state: 'active', endDate: '2026-03-01T15:00:00Z' } }));
  assert.equal(r.status, STATUS.ON_TRACK);
});

test('sprint ending before the promise is ON_TRACK with slack', () => {
  const r = run(promise(), work({ sprint: { name: 'Sprint 14', state: 'active', endDate: '2026-03-10T12:00:00.000Z' } }));
  assert.equal(r.status, STATUS.ON_TRACK);
  assert.equal(r.forecastSource, 'sprint');
  assert.equal(r.slackDays, 5);
});

test('moving the work to a later sprint makes the promise AT_RISK, with evidence', () => {
  const r = run(promise(), work({ sprint: { name: 'Sprint 15', state: 'future', endDate: '2026-03-24T12:00:00.000Z' } }));
  assert.equal(r.status, STATUS.AT_RISK);
  assert.match(r.reasons[0], /9 days after the promised 15 Mar 2026/);
  assert.match(r.reasons[0], /Sprint 15/);
});

test('closed sprints are ignored', () => {
  const f = forecastWork(work({ sprint: { name: 'Old', state: 'closed', endDate: '2026-02-01' }, dueDate: '2026-03-12' }), TODAY);
  assert.equal(f.source, 'due');
});

test('fix version release drives the forecast when development finishes first', () => {
  const r = run(
    promise(),
    work({
      sprint: { name: 'Sprint 14', state: 'active', endDate: '2026-03-06T00:00:00Z' },
      fixVersions: [{ name: 'v2.4', releaseDate: '2026-03-12', released: false }],
    })
  );
  assert.equal(r.status, STATUS.ON_TRACK);
  assert.equal(r.forecastSource, 'release');
  assert.equal(r.forecastDate, '2026-03-12');
});

test('a sprint ending after the release date means the work misses the release', () => {
  const r = run(
    promise({ dueDate: '2026-03-13' }),
    work({
      sprint: { name: 'Sprint 15', state: 'future', endDate: '2026-03-20T00:00:00Z' },
      fixVersions: [{ name: 'v2.4', releaseDate: '2026-03-12', released: false }],
    })
  );
  assert.equal(r.status, STATUS.AT_RISK);
  assert.equal(r.forecastDate, '2026-03-20');
  assert.ok(r.reasons.some((x) => /miss that release/.test(x)));
});

test('released fix version without the work is called out', () => {
  const f = forecastWork(work({ fixVersions: [{ name: 'v2.3', releaseDate: '2026-02-01', released: true }], dueDate: '2026-03-10' }), TODAY);
  assert.ok(f.notes.some((n) => /already released without this work/.test(n)));
  assert.equal(f.source, 'due');
});

test('an epic lands when its last open story lands', () => {
  const epic = work({
    key: 'PLAT-10',
    children: [
      work({ key: 'PLAT-11', sprint: { name: 'Sprint 14', state: 'active', endDate: '2026-03-06T00:00:00Z' } }),
      work({ key: 'PLAT-12', sprint: { name: 'Sprint 15', state: 'future', endDate: '2026-03-20T00:00:00Z' } }),
      work({ key: 'PLAT-13', statusCategory: 'done' }),
    ],
    childrenTotal: 3,
  });
  const r = run(promise({ deliveringIssueKey: 'PLAT-10' }), epic);
  assert.equal(r.status, STATUS.AT_RISK);
  assert.equal(r.forecastSource, 'children');
  assert.match(r.reasons[0], /PLAT-12/);
});

test('undated stories under an epic are reported', () => {
  const epic = work({ key: 'PLAT-10', children: [work({ key: 'PLAT-11', dueDate: '2026-03-08' }), work({ key: 'PLAT-12' })], childrenTotal: 2 });
  const r = run(promise({ deliveringIssueKey: 'PLAT-10' }), epic);
  assert.equal(r.status, STATUS.ON_TRACK);
  assert.ok(r.reasons.some((x) => /1 open story under it has no sprint/.test(x)));
});

test('an epic whose stories are all done is ready', () => {
  const epic = work({ key: 'PLAT-10', children: [work({ key: 'PLAT-11', statusCategory: 'done' })], childrenTotal: 1 });
  const r = run(promise({ deliveringIssueKey: 'PLAT-10' }), epic);
  assert.equal(r.status, STATUS.ON_TRACK);
  assert.match(r.reasons[0], /its only story is done/);
});

test('unscheduled work close to the promise is AT_RISK, far away is NO_PLAN', () => {
  assert.equal(run(promise(), work()).status, STATUS.AT_RISK);
  assert.equal(run(promise({ dueDate: '2026-05-01' }), work()).status, STATUS.NO_PLAN);
});

test('blocked work is AT_RISK even when the dates look fine', () => {
  const r = run(promise(), work({ flagged: true, sprint: { name: 'S14', state: 'active', endDate: '2026-03-05T00:00:00Z' } }));
  assert.equal(r.status, STATUS.AT_RISK);
  assert.match(r.reasons[0], /flagged as blocked/);
});

test('a blocked story under an epic makes the epic promise AT_RISK', () => {
  const epic = work({ key: 'PLAT-10', children: [work({ key: 'PLAT-11', flagged: true, dueDate: '2026-03-05' })], childrenTotal: 1 });
  const r = run(promise({ deliveringIssueKey: 'PLAT-10' }), epic);
  assert.equal(r.status, STATUS.AT_RISK);
  assert.match(r.reasons[0], /PLAT-11 is flagged/);
});

test('work not started a few days before the promise is AT_RISK', () => {
  const r = run(promise({ dueDate: '2026-03-05' }), work({ statusCategory: 'new', statusName: 'To Do', dueDate: '2026-03-04' }));
  assert.equal(r.status, STATUS.AT_RISK);
  assert.ok(r.reasons.some((x) => /hasn't started/.test(x)));
});

test('missing work is AT_RISK, or BROKEN once overdue', () => {
  assert.equal(run(promise(), null).status, STATUS.AT_RISK);
  assert.equal(run(promise({ dueDate: '2026-02-01' }), null).status, STATUS.BROKEN);
});

test('withdrawn promises are left alone', () => {
  assert.equal(run(promise({ withdrawn: true }), work()).status, STATUS.WITHDRAWN);
});

test('tight slack produces a warning but stays on track', () => {
  const r = run(promise(), work({ sprint: { name: 'S', state: 'active', endDate: '2026-03-14T00:00:00Z' } }));
  assert.equal(r.status, STATUS.ON_TRACK);
  assert.match(r.reasons[0], /only 1 day of slack/);
});

test('alerts fire only when a promise gets worse', () => {
  assert.equal(shouldAlert(STATUS.ON_TRACK, STATUS.AT_RISK), true);
  assert.equal(shouldAlert(STATUS.AT_RISK, STATUS.BROKEN), true);
  assert.equal(shouldAlert(STATUS.ON_TRACK, STATUS.KEPT_LATE), true);
  assert.equal(shouldAlert(STATUS.AT_RISK, STATUS.ON_TRACK), false);
  assert.equal(shouldAlert(STATUS.AT_RISK, STATUS.AT_RISK), false);
  assert.equal(shouldAlert(undefined, STATUS.AT_RISK), false);
  assert.equal(shouldAlert(STATUS.ON_TRACK, STATUS.NO_PLAN), false);
});

test('summary and reliability per customer', () => {
  const list = [
    { customer: 'Acme', status: STATUS.KEPT, dueDate: '2026-02-01' },
    { customer: 'Acme', status: STATUS.KEPT_LATE, dueDate: '2026-02-02' },
    { customer: 'Acme', status: STATUS.AT_RISK, dueDate: '2026-03-10' },
    { customer: 'Zimtel', status: STATUS.BROKEN, dueDate: '2026-02-20' },
    { customer: 'Zimtel', status: STATUS.WITHDRAWN, dueDate: '2026-02-20' },
  ];
  const s = summarise(list);
  assert.equal(s.total, 4);
  assert.equal(s.open, 2);
  assert.equal(s.reliability, 33);
  const rows = byCustomer(list);
  assert.equal(rows[0].customer, 'Zimtel');
  assert.equal(rows[0].reliability, 0);
  assert.equal(rows[1].reliability, 50);
  assert.equal(rows[1].nextDue, '2026-03-10');
});

test('renegotiated promise is judged against the current dueDate, not originalDueDate', () => {
  // Originally promised 1 Mar, renegotiated to 15 Mar, delivered 10 Mar: still kept.
  const renegotiated = promise({ originalDueDate: '2026-03-01', dueDate: '2026-03-15' });
  const delivered = run(renegotiated, work({ statusCategory: 'done', resolutionDate: '2026-03-10T09:00:00.000Z' }));
  assert.equal(delivered.status, STATUS.KEPT);
  // Before delivery, a sprint ending 12 Mar is on track for the new date even though it misses the original.
  const open = evaluatePromise({ promise: { ...renegotiated }, work: work({ sprint: { name: 'S', state: 'active', endDate: '2026-03-12T12:00:00Z' } }), today: '2026-02-20' });
  assert.equal(open.status, STATUS.ON_TRACK);
});
