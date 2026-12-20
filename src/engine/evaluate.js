// PromiseKeeper engine.
//
// Pure functions, no Forge or Jira calls, so every rule is unit-tested.
// Input is a promise plus a normalised "work" object describing the Jira work
// that has to deliver it. Output is a status and the evidence behind it.

import { daysBetween, formatDate, maxDate, minDate, plural, toIsoDate } from './dates.js';

export const STATUS = Object.freeze({
  ON_TRACK: 'ON_TRACK',
  NO_PLAN: 'NO_PLAN',
  AT_RISK: 'AT_RISK',
  BROKEN: 'BROKEN',
  KEPT: 'KEPT',
  KEPT_LATE: 'KEPT_LATE',
  WITHDRAWN: 'WITHDRAWN',
});

export const STATUS_META = Object.freeze({
  KEPT: { label: 'Kept', appearance: 'success', severity: 0, open: false },
  ON_TRACK: { label: 'On track', appearance: 'success', severity: 1, open: true },
  NO_PLAN: { label: 'Not scheduled', appearance: 'default', severity: 2, open: true },
  AT_RISK: { label: 'At risk', appearance: 'moved', severity: 3, open: true },
  KEPT_LATE: { label: 'Delivered late', appearance: 'removed', severity: 4, open: false },
  BROKEN: { label: 'Broken', appearance: 'removed', severity: 5, open: true },
  WITHDRAWN: { label: 'Withdrawn', appearance: 'default', severity: -1, open: false },
});

export const DEFAULT_OPTIONS = Object.freeze({
  // Unscheduled work this close to the promise date counts as at risk.
  noPlanWindowDays: 21,
  // Work that hasn't started this close to the promise date counts as at risk.
  notStartedWindowDays: 7,
  // Forecasts that land within this many days of the promise get a warning.
  tightSlackDays: 2,
});

export function severity(status) {
  return STATUS_META[status]?.severity ?? 1;
}

/** Statuses that deserve a notification when a promise moves into them. */
const ALERT_STATUSES = new Set([STATUS.AT_RISK, STATUS.BROKEN, STATUS.KEPT_LATE]);

/** True when a status change should alert the promise owner. */
export function shouldAlert(previous, next) {
  if (!previous || previous === next) return false;
  if (previous === STATUS.WITHDRAWN || next === STATUS.WITHDRAWN) return false;
  return ALERT_STATUSES.has(next) && severity(next) > severity(previous);
}

function isDone(work) {
  return work?.statusCategory === 'done';
}

function isStarted(work) {
  if (!work) return false;
  if (work.statusCategory && work.statusCategory !== 'new') return true;
  return (work.children || []).some((c) => c.statusCategory && c.statusCategory !== 'new');
}

function openSprint(work) {
  const s = work?.sprint;
  if (!s || s.state === 'closed') return null;
  const end = toIsoDate(s.endDate);
  return end ? { name: s.name, date: end, state: s.state } : null;
}

function nextRelease(work) {
  const versions = work?.fixVersions || [];
  const unreleased = versions
    .filter((v) => !v.released && v.releaseDate)
    .map((v) => ({ name: v.name, date: toIsoDate(v.releaseDate) }))
    .filter((v) => v.date);
  if (unreleased.length === 0) return null;
  const date = minDate(unreleased.map((v) => v.date));
  return unreleased.find((v) => v.date === date);
}

/**
 * Forecast when a piece of work will reach the customer.
 * Returns { date, source, label, notes[] } where date may be null.
 */
export function forecastWork(work, today) {
  const notes = [];
  if (!work) return { date: null, source: null, label: null, notes };

  const release = nextRelease(work);
  const sprint = openSprint(work);
  const versions = work.fixVersions || [];
  if (versions.length > 0 && !release && versions.every((v) => v.released)) {
    notes.push(
      `Its fix version (${versions.map((v) => v.name).join(', ')}) was already released without this work.`
    );
  }

  // Children (stories under an epic): the work lands when its last open child lands.
  let childSignal = null;
  if (Array.isArray(work.children)) {
    const open = work.children.filter((c) => !isDone(c));
    const total = work.childrenTotal ?? work.children.length;
    if (total > 0 && open.length === 0) {
      childSignal = { date: today, key: null, label: total === 1 ? 'its only story is done' : `all ${total} stories are done` };
    } else if (open.length > 0) {
      const dated = open
        .map((c) => ({ key: c.key, f: forecastWork({ ...c, children: undefined }, today) }))
        .filter((x) => x.f.date);
      const undated = open.length - dated.length;
      if (undated > 0) {
        notes.push(`${plural(undated, 'open story')} under it ${undated === 1 ? 'has' : 'have'} no sprint, release or due date.`);
      }
      if (dated.length > 0) {
        const latest = dated.reduce((a, b) => (a.f.date >= b.f.date ? a : b));
        childSignal = {
          date: latest.f.date,
          key: latest.key,
          label: `its last open story, ${latest.key}, lands ${formatDate(latest.f.date)} (${latest.f.label})`,
        };
      }
    }
  }

  const devCandidates = [];
  if (sprint) devCandidates.push({ date: sprint.date, source: 'sprint', label: `sprint "${sprint.name}" ends ${formatDate(sprint.date)}` });
  if (childSignal) devCandidates.push({ date: childSignal.date, source: 'children', label: childSignal.label });
  const dev = devCandidates.length
    ? devCandidates.reduce((a, b) => (a.date >= b.date ? a : b))
    : null;

  if (release) {
    if (dev && dev.date > release.date) {
      notes.push(
        `Development finishes after fix version "${release.name}" ships on ${formatDate(release.date)}, so this work will miss that release.`
      );
      return { date: dev.date, source: dev.source, label: `${dev.label}, after the ${release.name} release`, notes };
    }
    return { date: release.date, source: 'release', label: `fix version "${release.name}" releases ${formatDate(release.date)}`, notes };
  }
  if (dev) return { date: dev.date, source: dev.source, label: dev.label, notes };

  const due = toIsoDate(work.dueDate);
  if (due) return { date: due, source: 'due', label: `its due date is ${formatDate(due)}`, notes };

  return { date: null, source: null, label: null, notes };
}

function flaggedKeys(work) {
  const keys = [];
  if (work?.flagged) keys.push(work.key);
  for (const c of work?.children || []) {
    if (c.flagged && !isDone(c)) keys.push(c.key);
  }
  return keys;
}

/**
 * Evaluate one promise against the work that delivers it.
 * @param {{promise: object, work: object|null, today: string, options?: object}} args
 */
export function evaluatePromise({ promise, work, today, options = {} }) {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const due = toIsoDate(promise.dueDate);
  const base = { evaluatedAt: today, forecastDate: null, forecastSource: null, forecastLabel: null, slackDays: null };

  if (promise.withdrawn) {
    return { ...base, status: STATUS.WITHDRAWN, reasons: ['This promise was withdrawn.'] };
  }
  if (!due) {
    return { ...base, status: STATUS.AT_RISK, reasons: ['The promise has no valid date.'] };
  }

  const daysToDue = daysBetween(today, due);
  const deliveringKey = promise.deliveringIssueKey;

  // Delivered.
  if (work && isDone(work)) {
    const delivered = toIsoDate(work.resolutionDate) || today;
    const diff = daysBetween(delivered, due);
    if (diff >= 0) {
      return {
        ...base,
        status: STATUS.KEPT,
        forecastDate: delivered,
        forecastSource: 'done',
        forecastLabel: `delivered ${formatDate(delivered)}`,
        slackDays: diff,
        reasons: [
          diff === 0
            ? `Delivered on the promised day, ${formatDate(due)}.`
            : `Delivered ${formatDate(delivered)}, ${plural(diff, 'day')} before the promised ${formatDate(due)}.`,
        ],
      };
    }
    return {
      ...base,
      status: STATUS.KEPT_LATE,
      forecastDate: delivered,
      forecastSource: 'done',
      forecastLabel: `delivered ${formatDate(delivered)}`,
      slackDays: diff,
      reasons: [`Delivered ${formatDate(delivered)}, ${plural(-diff, 'day')} after the promised ${formatDate(due)}.`],
    };
  }

  if (!work) {
    const reasons = [`The delivering work ${deliveringKey || ''} can't be found. It may have been deleted or moved.`.replace('  ', ' ')];
    if (daysToDue < 0) {
      return { ...base, status: STATUS.BROKEN, reasons: [`Promised for ${formatDate(due)} and now ${plural(-daysToDue, 'day')} overdue.`, ...reasons] };
    }
    return { ...base, status: STATUS.AT_RISK, reasons };
  }

  const forecast = forecastWork(work, today);
  const result = {
    ...base,
    forecastDate: forecast.date,
    forecastSource: forecast.source,
    forecastLabel: forecast.label,
    slackDays: forecast.date ? daysBetween(forecast.date, due) : null,
  };

  // Overdue and not delivered.
  if (daysToDue < 0) {
    const reasons = [`Promised for ${formatDate(due)} and now ${plural(-daysToDue, 'day')} overdue. ${work.key} is still "${work.statusName || 'open'}".`];
    if (forecast.date) reasons.push(`Current forecast: ${formatDate(forecast.date)}, because ${forecast.label}.`);
    else reasons.push('Nothing schedules the remaining work.');
    return { ...result, status: STATUS.BROKEN, reasons: [...reasons, ...forecast.notes] };
  }

  const findings = []; // { status, reason }

  if (!forecast.date) {
    if (daysToDue <= opts.noPlanWindowDays) {
      findings.push({
        status: STATUS.AT_RISK,
        reason: `Nothing schedules ${work.key}: no sprint, fix version or due date, and the promise is due in ${plural(daysToDue, 'day')}.`,
      });
    } else {
      findings.push({
        status: STATUS.NO_PLAN,
        reason: `${work.key} isn't scheduled yet. The promise is due in ${plural(daysToDue, 'day')}.`,
      });
    }
  } else if (forecast.date > due) {
    findings.push({
      status: STATUS.AT_RISK,
      reason: `Forecast ${formatDate(forecast.date)} is ${plural(daysBetween(due, forecast.date), 'day')} after the promised ${formatDate(due)}, because ${forecast.label}.`,
    });
  } else {
    const slack = daysBetween(forecast.date, due);
    findings.push({
      status: STATUS.ON_TRACK,
      reason:
        slack <= opts.tightSlackDays
          ? `Forecast ${formatDate(forecast.date)} leaves only ${plural(slack, 'day')} of slack before ${formatDate(due)} (${forecast.label}).`
          : `Forecast ${formatDate(forecast.date)}, ${plural(slack, 'day')} ahead of the promised ${formatDate(due)}, because ${forecast.label}.`,
    });
  }

  const blocked = flaggedKeys(work);
  if (blocked.length > 0) {
    findings.push({ status: STATUS.AT_RISK, reason: `${blocked.join(', ')} ${blocked.length === 1 ? 'is' : 'are'} flagged as blocked.` });
  }

  if (!isStarted(work) && daysToDue <= opts.notStartedWindowDays) {
    findings.push({
      status: STATUS.AT_RISK,
      reason: `Work hasn't started and the promise is due in ${plural(daysToDue, 'day')}.`,
    });
  }

  const worst = findings.reduce((a, b) => (severity(b.status) > severity(a.status) ? b : a));
  const reasons = [worst.reason, ...findings.filter((f) => f !== worst).map((f) => f.reason), ...forecast.notes];
  return { ...result, status: worst.status, reasons };
}

/**
 * Summarise a list of promises: counts per status and on-time reliability.
 * Reliability = kept on time / (kept + delivered late + broken).
 */
export function summarise(promises) {
  const counts = Object.fromEntries(Object.keys(STATUS).map((k) => [k, 0]));
  for (const p of promises) {
    const s = p.status || STATUS.ON_TRACK;
    counts[s] = (counts[s] || 0) + 1;
  }
  const judged = counts.KEPT + counts.KEPT_LATE + counts.BROKEN;
  const open = promises.filter((p) => STATUS_META[p.status || STATUS.ON_TRACK]?.open).length;
  return {
    total: promises.filter((p) => p.status !== STATUS.WITHDRAWN).length,
    open,
    counts,
    reliability: judged === 0 ? null : Math.round((counts.KEPT / judged) * 100),
  };
}

/** Per-customer roll-up for the ledger. */
export function byCustomer(promises) {
  const groups = new Map();
  for (const p of promises) {
    if (p.status === STATUS.WITHDRAWN) continue;
    const name = (p.customer || 'Unknown').trim();
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(p);
  }
  return [...groups.entries()]
    .map(([customer, list]) => {
      const s = summarise(list);
      const nextDue = minDate(list.filter((p) => STATUS_META[p.status]?.open).map((p) => p.dueDate));
      const worst = list.reduce((a, b) => (severity(b.status) > severity(a.status) ? b : a)).status;
      return { customer, ...s, nextDue, worst };
    })
    .sort((a, b) => severity(b.worst) - severity(a.worst) || (a.nextDue || '9999').localeCompare(b.nextDue || '9999'));
}

export { maxDate };
