// Status shown on the collapsed "Customer promises" panel, e.g. a lozenge reading "2 at risk".

import { issueView } from './service.js';
import { STATUS } from './engine/evaluate.js';

/** Pure: pick the worst status among the promises an issue carries or was made on. */
export function panelStatusFor(promises) {
  const live = promises.filter((p) => p.status !== STATUS.WITHDRAWN);
  if (live.length === 0) return {};
  const count = (...statuses) => live.filter((p) => statuses.includes(p.status)).length;
  const lozenge = (label, type) => ({ status: { type: 'lozenge', value: { label, type } } });
  const broken = count(STATUS.BROKEN);
  if (broken) return lozenge(`${broken} broken`, 'removed');
  const atRisk = count(STATUS.AT_RISK, STATUS.NO_PLAN);
  if (atRisk) return lozenge(`${atRisk} at risk`, 'moved');
  const onTrack = count(STATUS.ON_TRACK);
  if (onTrack) return lozenge(`${onTrack} on track`, 'success');
  return lozenge(`${live.length} delivered`, 'default');
}

export async function panelStatus(payload) {
  try {
    const key = payload?.extension?.issue?.key;
    if (!key) return {};
    const v = await issueView(key);
    const seen = new Map();
    for (const p of [...v.carrying, ...v.madeHere, ...v.viaParent]) seen.set(p.id, p);
    return panelStatusFor([...seen.values()]);
  } catch (e) {
    console.error('PromiseKeeper: panel status failed', e.message);
    return {};
  }
}
