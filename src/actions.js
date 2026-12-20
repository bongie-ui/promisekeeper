// Rovo agent actions (also exposed as MCP tools). Each returns plain JSON the agent turns into an answer.

import * as service from './service.js';
import * as store from './store.js';
import { STATUS, STATUS_META, byCustomer } from './engine/evaluate.js';
import { formatDate, todayIso, addDays } from './engine/dates.js';

function accountIdOf(payload, context) {
  return payload?.context?.accountId || context?.principal?.accountId || null;
}

function view(p) {
  const ev = p.evaluation || {};
  return {
    customer: p.customer,
    promise: p.commitment,
    promisedDate: formatDate(p.dueDate),
    status: STATUS_META[p.status]?.label || p.status,
    forecast: ev.forecastDate ? formatDate(ev.forecastDate) : 'not scheduled',
    forecastBasis: ev.forecastLabel || null,
    daysOfSlack: ev.slackDays,
    evidence: ev.reasons || [],
    deliveredBy: `${p.deliveringIssueKey}${p.deliveringSummary ? ` (${p.deliveringSummary})` : ''}`,
    madeOn: p.sourceIssueKey,
    ownerAccountId: p.ownerAccountId,
    originallyPromised: p.originalDueDate ? formatDate(p.originalDueDate) : null,
    lastChange: p.history?.[0] ? { from: p.history[0].from, to: p.history[0].to, change: p.history[0].change, at: p.history[0].at } : null,
  };
}

const matches = (a, b) => String(a || '').toLowerCase().includes(String(b || '').toLowerCase().trim());

function parseStatus(input) {
  const s = String(input || '').toLowerCase().replace(/[\s-]+/g, '_');
  const found = Object.keys(STATUS).find((k) => k.toLowerCase() === s || STATUS_META[k].label.toLowerCase().replace(/\s+/g, '_') === s);
  return found || null;
}

async function wrap(fn) {
  try {
    return await fn();
  } catch (e) {
    return { error: e.message || 'PromiseKeeper could not complete that request.' };
  }
}

export async function listPromises(payload) {
  return wrap(async () => {
    const status = parseStatus(payload?.status);
    let list = (await store.listPromises()).filter((p) => p.status !== STATUS.WITHDRAWN);
    if (payload?.customer) list = list.filter((p) => matches(p.customer, payload.customer));
    if (status) list = list.filter((p) => p.status === status);
    list.sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
    return { count: list.length, promises: list.slice(0, 30).map(view) };
  });
}

export async function getPromiseRisks(payload) {
  return wrap(async () => {
    const within = Number.isFinite(Number(payload?.withinDays)) && Number(payload.withinDays) > 0 ? Number(payload.withinDays) : 30;
    const horizon = addDays(todayIso(), within);
    const list = (await store.listPromises())
      .filter((p) => [STATUS.AT_RISK, STATUS.BROKEN, STATUS.NO_PLAN].includes(p.status) && p.dueDate <= horizon)
      .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
    return {
      window: `promises due by ${formatDate(horizon)}, plus any already broken`,
      count: list.length,
      promises: list.map(view),
    };
  });
}

export async function getIssuePromises(payload) {
  return wrap(async () => {
    const key = payload?.issueKey || payload?.context?.jira?.issueKey;
    if (!key) return { error: 'Tell me which Jira issue to check, for example PLAT-12.' };
    const v = await service.issueView(key);
    return {
      issueKey: v.issueKey,
      promisesThisWorkDelivers: v.carrying.map(view),
      promisesMadeOnThisTicket: v.madeHere.map(view),
      promisesCarriedByParent: v.parentKey ? { parent: v.parentKey, promises: v.viaParent.map(view) } : null,
    };
  });
}

export async function logPromise(payload, context) {
  return wrap(async () => {
    const p = await service.createPromise(
      {
        customer: payload?.customer,
        commitment: payload?.commitment,
        dueDate: payload?.dueDate,
        deliveringIssueKey: payload?.deliveringIssueKey,
        sourceIssueKey: payload?.sourceIssueKey || payload?.context?.jira?.issueKey,
      },
      accountIdOf(payload, context)
    );
    return { logged: true, promise: view(p) };
  });
}

export async function getCustomerReliability(payload) {
  return wrap(async () => {
    let rows = byCustomer((await store.listPromises()).filter((p) => p.status !== STATUS.WITHDRAWN));
    if (payload?.customer) rows = rows.filter((r) => matches(r.customer, payload.customer));
    return {
      note: 'Kept on time = promises delivered on or before the promised date, out of all promises that were delivered or are overdue.',
      customers: rows.map((r) => ({
        customer: r.customer,
        openPromises: r.open,
        atRisk: r.counts.AT_RISK,
        broken: r.counts.BROKEN,
        keptOnTime: r.counts.KEPT,
        deliveredLate: r.counts.KEPT_LATE,
        keptOnTimeRate: r.reliability === null ? 'no delivered promises yet' : `${r.reliability}%`,
        nextPromiseDue: r.nextDue ? formatDate(r.nextDue) : null,
      })),
    };
  });
}

export async function renegotiatePromise(payload, context) {
  return wrap(async () => {
    const found = await service.findOpenPromise({ id: payload?.id, customer: payload?.customer, commitment: payload?.commitment });
    if (!found) return { error: 'That promise no longer exists.' };
    const p = await service.renegotiate({ id: found.id, newDueDate: payload?.newDueDate, note: payload?.note }, accountIdOf(payload, context));
    return {
      renegotiated: true,
      originallyPromised: formatDate(p.originalDueDate),
      nowPromised: formatDate(p.dueDate),
      promise: view(p),
    };
  });
}
