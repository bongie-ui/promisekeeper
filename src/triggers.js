// Event and schedule handlers: keep every promise's status current.

import * as service from './service.js';
import { describeChange } from './notify.js';

/** Any issue change: re-check promises delivered by that issue or by its parent epic. */
export async function onIssueUpdated(event) {
  const key = event?.issue?.key;
  if (!key) return;
  const parentKey = event?.issue?.fields?.parent?.key;
  try {
    await service.recheckForIssue(
      key,
      {
        cause: 'issue-updated',
        actorAccountId: event.atlassianId || null,
        change: describeChange(event.changelog),
      },
      parentKey
    );
  } catch (e) {
    console.error(`PromiseKeeper: re-check after ${key} changed failed`, e);
  }
}

/** Sprint or version dates changed: those affect many issues, so re-check everything open. */
export async function onPlanChanged(event) {
  try {
    await service.recheckAll({ cause: event?.eventType || 'plan-changed', actorAccountId: event?.atlassianId || null });
  } catch (e) {
    console.error('PromiseKeeper: re-check after a plan change failed', e);
  }
}

/** Hourly: dates move forward even when nobody touches Jira. */
export async function onSchedule() {
  try {
    const results = await service.recheckAll({ cause: 'scheduled' });
    const nudged = await service.nudgeDueSoon();
    console.log(`PromiseKeeper: hourly check of ${results.length} promises, ${results.filter((r) => r.changed).length} changed, ${nudged} due-soon reminders`);
  } catch (e) {
    console.error('PromiseKeeper: hourly check failed', e);
  }
}
