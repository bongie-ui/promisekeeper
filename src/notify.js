// Builds the internal Jira comments PromiseKeeper posts when a promise gets worse.

import { STATUS_META } from './engine/evaluate.js';
import { formatDate } from './engine/dates.js';

const text = (t, marks) => (marks ? { type: 'text', text: t, marks } : { type: 'text', text: t });
const strong = (t) => text(t, [{ type: 'strong' }]);
const em = (t) => text(t, [{ type: 'em' }]);
const mention = (accountId) => ({ type: 'mention', attrs: { id: accountId } });
const para = (...content) => ({ type: 'paragraph', content: content.filter(Boolean) });
const doc = (...content) => ({ version: 1, type: 'doc', content });

const ICON = { AT_RISK: '⚠️', BROKEN: '🔴', KEPT_LATE: '🟠' };

/** Comment for the ticket where the promise was made (the owner's view). */
export function ownerAlert(promise, { change, changedKey } = {}) {
  const meta = STATUS_META[promise.status];
  const ev = promise.evaluation || {};
  return doc(
    para(
      text(`${ICON[promise.status] || '⚠️'} `),
      promise.ownerAccountId ? mention(promise.ownerAccountId) : null,
      text(' the promise to '),
      strong(promise.customer),
      text(' is now '),
      strong(meta.label.toLowerCase()),
      text('.')
    ),
    para(
      text('Promised: '),
      em(`"${promise.commitment}"`),
      text(` by ${formatDate(promise.dueDate)}. Delivered by ${promise.deliveringIssueKey}.`)
    ),
    para(strong('Why: '), text((ev.reasons || [])[0] || 'The delivery forecast changed.')),
    change ? para(strong('What changed: '), text(`${changedKey || promise.deliveringIssueKey}: ${change}`)) : null,
    para(em('PromiseKeeper · internal note, not visible to the customer.'))
  );
}

/** Daily reminder on the ticket where the promise was made, when the promised date is close. */
export function dueSoonNudge(promise, daysLeft) {
  const meta = STATUS_META[promise.status];
  const ev = promise.evaluation || {};
  const when = daysLeft === 0 ? 'today' : daysLeft === 1 ? 'tomorrow' : `in ${daysLeft} days`;
  return doc(
    para(
      text('⏰ '),
      promise.ownerAccountId ? mention(promise.ownerAccountId) : null,
      text(' the promise to '),
      strong(promise.customer),
      text(` is due ${when} (${formatDate(promise.dueDate)}) and isn't delivered yet. Status: `),
      strong(meta.label.toLowerCase()),
      text('.')
    ),
    para(text('Promised: '), em(`"${promise.commitment}"`), text(`. Delivered by ${promise.deliveringIssueKey}.`)),
    (ev.reasons || [])[0] ? para(strong('Forecast: '), text(ev.reasons[0])) : null,
    para(em('PromiseKeeper · daily reminder, internal note, not visible to the customer.'))
  );
}

/** Comment for the delivering work (the engineer's view). */
export function workAlert(promise, { actorAccountId, change } = {}) {
  const ev = promise.evaluation || {};
  return doc(
    para(
      text(`${ICON[promise.status] || '⚠️'} `),
      actorAccountId ? mention(actorAccountId) : null,
      text(actorAccountId ? ' this change affects a customer promise. ' : 'A customer promise is affected. '),
      strong(promise.customer),
      text(` was promised "${promise.commitment}" by ${formatDate(promise.dueDate)}.`)
    ),
    para(text((ev.reasons || [])[0] || ''), change ? text(` (Change: ${change})`) : null),
    para(
      text('The promise owner '),
      promise.ownerAccountId ? mention(promise.ownerAccountId) : text('(unassigned)'),
      text(` has been notified on ${promise.sourceIssueKey}.`)
    ),
    para(em('PromiseKeeper'))
  );
}

const TRACKED_FIELDS = {
  Sprint: 'Sprint',
  'Fix Version': 'Fix version',
  duedate: 'Due date',
  status: 'Status',
  Flagged: 'Flagged',
  IssueParentAssociation: 'Parent',
  Parent: 'Parent',
  resolution: 'Resolution',
};

/** Jira writes dates in changelogs as "2027-01-13 00:00:00.0"; show them as "13 Jan 2027". */
function changeValue(v) {
  if (!v) return 'none';
  const m = /^(\d{4}-\d{2}-\d{2})(?:[ T]00:00:00(?:\.0+)?)?$/.exec(String(v).trim());
  return m ? formatDate(m[1]) : v;
}

/** "Sprint: Sprint 14 → Sprint 15; Due date: 2026-03-10 → 2026-03-20" */
export function describeChange(changelog) {
  const items = changelog?.items || [];
  const parts = items.filter((i) => TRACKED_FIELDS[i?.field]).map(describeItem);
  return parts.length ? parts.slice(0, 3).join('; ') : null;
}

// Changelog items may lack fromString/toString (for example a sprint moved on the backlog only
// carries sprint IDs). Read own properties only, so a missing "toString" never resolves to
// Object.prototype.toString.
const own = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
const isIdList = (v) => typeof v === 'string' && /^\d+(\s*,\s*\d+)*$/.test(v.trim());

function describeItem(item) {
  const label = TRACKED_FIELDS[item.field];
  const from = own(item, 'fromString') ?? own(item, 'from');
  const to = own(item, 'toString') ?? own(item, 'to');
  if ((from == null || from === '') && (to == null || to === '')) return `${label} changed`;
  if (label === 'Sprint' && (isIdList(from) || isIdList(to))) return `${label} changed`;
  return `${label}: ${changeValue(from)} → ${changeValue(to)}`;
}
