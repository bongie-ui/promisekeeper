// PromiseKeeper service layer: create, re-check, notify, list.

import { evaluatePromise, shouldAlert, summarise, byCustomer, severity, STATUS, STATUS_META } from './engine/evaluate.js';
import { todayIso, addDays, isValidIsoDate, daysBetween } from './engine/dates.js';
import * as store from './store.js';
import { loadWork, getParentKey, addInternalComment, getStandardIssueType, createIssue, assignIssue, transitionToDone, ISSUE_KEY } from './jira.js';
import { ownerAlert, workAlert, dueSoonNudge } from './notify.js';

const HISTORY_LIMIT = 25;

export class UserError extends Error {}

function newId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function cleanKey(key) {
  return String(key || '').trim().toUpperCase();
}

/** Use the existing spelling of a customer name if we already know it. */
async function canonicalCustomer(name) {
  const trimmed = String(name || '').trim().replace(/\s+/g, ' ');
  const existing = await store.listPromises();
  const match = existing.find((p) => p.customer?.toLowerCase() === trimmed.toLowerCase());
  return match ? match.customer : trimmed;
}

function applyEvaluation(promise, result, ctx = {}) {
  const previous = promise.status;
  const now = new Date().toISOString();
  promise.evaluation = result;
  promise.status = result.status;
  promise.updatedAt = now;
  if (previous !== result.status) {
    promise.history = [
      {
        at: now,
        type: previous ? 'status' : 'created',
        from: previous || null,
        to: result.status,
        reason: result.reasons?.[0] || null,
        by: ctx.actorAccountId || null,
        change: ctx.change || null,
        cause: ctx.cause || null,
      },
      ...(promise.history || []),
    ].slice(0, HISTORY_LIMIT);
  }
  return { changed: previous !== result.status, alert: shouldAlert(previous, result.status) };
}

async function notify(promise, ctx) {
  try {
    await addInternalComment(promise.sourceIssueKey, ownerAlert(promise, ctx));
  } catch (e) {
    console.error(`PromiseKeeper: couldn't comment on ${promise.sourceIssueKey}`, e.message);
  }
  if (promise.deliveringIssueKey !== promise.sourceIssueKey) {
    try {
      await addInternalComment(promise.deliveringIssueKey, workAlert(promise, ctx));
    } catch (e) {
      console.error(`PromiseKeeper: couldn't comment on ${promise.deliveringIssueKey}`, e.message);
    }
  }
}

export async function createPromise(input, actorAccountId) {
  const customer = await canonicalCustomer(input.customer);
  const commitment = String(input.commitment || '').trim();
  const dueDate = String(input.dueDate || '').trim();
  const deliveringIssueKey = cleanKey(input.deliveringIssueKey);
  const sourceIssueKey = cleanKey(input.sourceIssueKey) || deliveringIssueKey;

  if (!customer) throw new UserError('Add the customer the promise was made to.');
  if (customer.length > 80) throw new UserError('Keep the customer name under 80 characters.');
  if (!commitment) throw new UserError('Describe what was promised.');
  if (commitment.length > 500) throw new UserError('Keep the promise under 500 characters.');
  if (!isValidIsoDate(dueDate)) throw new UserError('Pick the date that was promised (a real date, written YYYY-MM-DD).');
  if (!ISSUE_KEY.test(deliveringIssueKey)) throw new UserError('Enter the Jira key of the work that delivers this, e.g. PLAT-12.');
  if (!ISSUE_KEY.test(sourceIssueKey)) throw new UserError('The ticket where the promise was made has an invalid key.');

  const work = await loadWork(deliveringIssueKey);
  if (!work) throw new UserError(`PromiseKeeper can't find ${deliveringIssueKey}. Check the key, and that the app can see that project.`);

  const now = new Date().toISOString();
  const promise = {
    id: newId(),
    customer,
    contact: String(input.contact || '').trim() || null,
    commitment,
    dueDate,
    deliveringIssueKey,
    deliveringSummary: work.summary,
    sourceIssueKey,
    ownerAccountId: input.ownerAccountId || actorAccountId || null,
    createdBy: actorAccountId || null,
    createdAt: now,
    sample: !!input.sample,
    history: [],
  };
  applyEvaluation(promise, evaluatePromise({ promise, work, today: todayIso() }), { actorAccountId, cause: 'created' });
  await store.savePromise(promise);
  await store.index(sourceIssueKey, promise.id);
  await store.index(deliveringIssueKey, promise.id);
  if (work.hierarchyLevel >= 1) await store.watchParent(deliveringIssueKey);
  return promise;
}

/**
 * Re-evaluate a set of promises. Loads each delivering issue once.
 * ctx: { cause, actorAccountId, change, changedKey, notify = true }
 */
export async function recheck(promises, ctx = {}) {
  const today = todayIso();
  const byWork = new Map();
  for (const p of promises) {
    if (p.status === STATUS.WITHDRAWN) continue;
    if (!byWork.has(p.deliveringIssueKey)) byWork.set(p.deliveringIssueKey, []);
    byWork.get(p.deliveringIssueKey).push(p);
  }
  const results = [];
  for (const [key, list] of byWork) {
    const work = await loadWork(key);
    for (const p of list) {
      if (work?.summary) p.deliveringSummary = work.summary;
      const outcome = applyEvaluation(p, evaluatePromise({ promise: p, work, today }), ctx);
      await store.savePromise(p);
      if (outcome.alert && ctx.notify !== false) await notify(p, ctx);
      results.push({ id: p.id, status: p.status, changed: outcome.changed, alerted: outcome.alert });
    }
  }
  return results;
}

/** Re-check promises affected by a change to one issue (directly, or through its parent epic). */
export async function recheckForIssue(issueKey, ctx = {}, knownParentKey) {
  const key = cleanKey(issueKey);
  let ids = await store.promiseIdsForIssue(key);
  let parentKey = knownParentKey || null;
  const parents = await store.watchedParents();
  if (!parentKey && parents.length > 0) parentKey = await getParentKey(key);
  if (parentKey && parents.includes(parentKey)) ids = [...ids, ...(await store.promiseIdsForIssue(parentKey))];
  if (ids.length === 0) return [];
  const promises = await store.getPromisesByIds(ids);
  return recheck(promises, { ...ctx, changedKey: key });
}

export async function recheckAll(ctx = {}) {
  const promises = await store.listPromises();
  return recheck(promises.filter((p) => STATUS_META[p.status]?.open), ctx);
}

const NUDGE_DAYS = 3;

/**
 * Once a day, remind the promise owner about open promises due within 3 days, even when on track.
 * `lastNudgedOn` makes sure a promise is nudged at most once per calendar day.
 */
export async function nudgeDueSoon(today = todayIso()) {
  const due = (await store.listPromises()).filter((p) => {
    if (!STATUS_META[p.status]?.open || p.status === STATUS.BROKEN) return false;
    const left = daysBetween(today, p.dueDate);
    return left >= 0 && left <= NUDGE_DAYS && p.lastNudgedOn !== today;
  });
  let sent = 0;
  for (const p of due) {
    try {
      await addInternalComment(p.sourceIssueKey, dueSoonNudge(p, daysBetween(today, p.dueDate)));
      sent += 1;
    } catch (e) {
      console.error(`PromiseKeeper: couldn't post the due-soon reminder on ${p.sourceIssueKey}`, e.message);
      continue;
    }
    p.lastNudgedOn = today;
    await store.savePromise(p);
  }
  return sent;
}

export async function recheckOne(id, actorAccountId) {
  const p = await store.getPromise(id);
  if (!p) throw new UserError('That promise no longer exists.');
  await recheck([p], { cause: 'manual', actorAccountId });
  return store.getPromise(id);
}

export async function withdraw(id, actorAccountId) {
  const p = await store.getPromise(id);
  if (!p) throw new UserError('That promise no longer exists.');
  p.withdrawn = true;
  applyEvaluation(p, evaluatePromise({ promise: p, work: null, today: todayIso() }), { actorAccountId, cause: 'withdrawn' });
  await store.savePromise(p);
  return p;
}

/** Record a new date agreed with the customer. The original date is kept, once, for the record. */
export async function renegotiate({ id, newDueDate, note }, actorAccountId) {
  const p = await store.getPromise(id);
  if (!p) throw new UserError('That promise no longer exists.');
  if (!STATUS_META[p.status]?.open) throw new UserError('Only open promises can be renegotiated.');
  const to = String(newDueDate || '').trim();
  if (!isValidIsoDate(to)) throw new UserError('Pick the new date agreed with the customer (YYYY-MM-DD).');
  if (to === p.dueDate) throw new UserError('That is already the promised date.');
  const cleanNote = String(note || '').trim().slice(0, 300) || null;
  const from = p.dueDate;
  if (!p.originalDueDate) p.originalDueDate = from;
  p.dueDate = to;
  p.history = [
    { at: new Date().toISOString(), type: 'renegotiated', from, to, note: cleanNote, by: actorAccountId || null, cause: 'renegotiated' },
    ...(p.history || []),
  ].slice(0, HISTORY_LIMIT);
  await store.savePromise(p);
  await recheck([p], { cause: 'renegotiated', actorAccountId });
  return store.getPromise(id);
}

/** Find one open promise by id, or by customer and (part of) what was promised. */
export async function findOpenPromise({ id, customer, commitment }) {
  if (id) return store.getPromise(id);
  const has = (a, b) => String(a || '').toLowerCase().includes(String(b || '').toLowerCase().trim());
  const open = (await store.listPromises()).filter((p) => STATUS_META[p.status]?.open);
  const hits = open.filter((p) => (!customer || has(p.customer, customer)) && (!commitment || has(p.commitment, commitment)));
  if (hits.length === 1) return hits[0];
  if (hits.length === 0) throw new UserError('No open promise matches that customer and description.');
  throw new UserError(`More than one open promise matches: ${hits.map((p) => `${p.customer}: "${p.commitment}"`).join('; ')}. Say which one.`);
}

function sortForDisplay(list) {
  return [...list].sort(
    (a, b) => severity(b.status) - severity(a.status) || String(a.dueDate).localeCompare(String(b.dueDate))
  );
}

export async function issueView(issueKey) {
  const key = cleanKey(issueKey);
  const own = await store.getPromisesByIds(await store.promiseIdsForIssue(key));
  const parentKey = await getParentKey(key);
  const viaParent = parentKey
    ? (await store.getPromisesByIds(await store.promiseIdsForIssue(parentKey))).filter((p) => p.deliveringIssueKey === parentKey)
    : [];
  return {
    issueKey: key,
    carrying: sortForDisplay(own.filter((p) => p.deliveringIssueKey === key)),
    madeHere: sortForDisplay(own.filter((p) => p.sourceIssueKey === key && p.deliveringIssueKey !== key)),
    parentKey,
    viaParent: sortForDisplay(viaParent),
  };
}

export async function ledger() {
  const all = await store.listPromises();
  const visible = all.filter((p) => p.status !== STATUS.WITHDRAWN);
  return {
    promises: sortForDisplay(all),
    summary: summarise(visible),
    customers: byCustomer(visible),
    lastChecked: visible.reduce((acc, p) => (p.updatedAt > acc ? p.updatedAt : acc), ''),
  };
}

// ---- Sample data, so judges can try the app on an empty site ----

export async function loadSampleData(projectKeyInput, actorAccountId) {
  const projectKey = cleanKey(projectKeyInput);
  if (!/^[A-Z][A-Z0-9_]{1,9}$/.test(projectKey)) throw new UserError('Enter a project key, for example PLAT.');
  const type = await getStandardIssueType(projectKey);
  if (!type) throw new UserError(`Couldn't find a Task or Story issue type in ${projectKey}.`);

  const t = todayIso();
  const specs = [
    { summary: 'Bulk CSV export of consignment history', due: addDays(t, 9), customer: 'Acme Logistics', promised: addDays(t, 14), commitment: 'Bulk CSV export of consignments for the Harare and Bulawayo depots' },
    { summary: 'Single sign-on with Azure AD', due: addDays(t, 24), customer: 'Kalahari Bank', promised: addDays(t, 12), commitment: 'SSO with their Azure AD tenant before their compliance audit in Harare' },
    { summary: 'Mobile money settlement report (ZiG and USD)', due: addDays(t, -1), customer: 'Zimtel', promised: addDays(t, -3), commitment: 'Daily mobile-money settlement report in ZiG and USD' },
    { summary: 'Webhook retries for the Beitbridge tracking feed', due: addDays(t, -2), customer: 'Acme Logistics', promised: addDays(t, 2), commitment: 'Automatic retries for the Beitbridge border tracking webhooks', done: true },
  ];

  const created = [];
  const warnings = [];
  for (const s of specs) {
    const issue = await createIssue({ projectKey, issueTypeId: type.id, summary: s.summary, dueDate: s.due });
    await assignIssue(issue.key, actorAccountId);
    if (issue.dueDateSkipped) warnings.push(`${issue.key}: the create screen has no Due date field, so this one shows as "not scheduled".`);
    if (s.done && !(await transitionToDone(issue.key))) warnings.push(`${issue.key}: couldn't move it to Done.`);
    const p = await createPromise(
      { customer: s.customer, commitment: s.commitment, dueDate: s.promised, deliveringIssueKey: issue.key, sourceIssueKey: issue.key, sample: true },
      actorAccountId
    );
    created.push({ issueKey: issue.key, customer: p.customer, status: p.status });
  }
  return { created, warnings };
}

export async function removeSampleData() {
  const all = await store.listPromises();
  const samples = all.filter((p) => p.sample);
  for (const p of samples) await store.removePromise(p);
  return { removed: samples.length };
}
