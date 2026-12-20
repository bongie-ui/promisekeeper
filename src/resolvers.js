// Resolvers called from the UI Kit screens.

import Resolver from '@forge/resolver';
import * as service from './service.js';

const resolver = new Resolver();

function safe(fn) {
  return async (req) => {
    try {
      return { ok: true, data: await fn(req) };
    } catch (e) {
      if (!(e instanceof service.UserError)) console.error('PromiseKeeper resolver error', e);
      return { ok: false, error: e.message || 'Something went wrong.' };
    }
  };
}

const issueKeyFrom = ({ payload, context }) => payload?.issueKey || context?.extension?.issue?.key;

resolver.define('getIssueView', safe((req) => service.issueView(issueKeyFrom(req))));

resolver.define(
  'createPromise',
  safe(({ payload, context }) =>
    service.createPromise(
      { ...payload, sourceIssueKey: payload.sourceIssueKey || context?.extension?.issue?.key },
      context.accountId
    )
  )
);

resolver.define('recheckPromise', safe(({ payload, context }) => service.recheckOne(payload.id, context.accountId)));
resolver.define('withdrawPromise', safe(({ payload, context }) => service.withdraw(payload.id, context.accountId)));
resolver.define('renegotiatePromise', safe(({ payload, context }) => service.renegotiate(payload, context.accountId)));
resolver.define('getLedger', safe(() => service.ledger()));
resolver.define(
  'recheckAll',
  safe(async ({ context }) => {
    const results = await service.recheckAll({ cause: 'manual', actorAccountId: context.accountId });
    return { checked: results.length, changed: results.filter((r) => r.changed).length };
  })
);
resolver.define('loadSampleData', safe(({ payload, context }) => service.loadSampleData(payload.projectKey, context.accountId)));
resolver.define('removeSampleData', safe(() => service.removeSampleData()));

export const handler = resolver.getDefinitions();
