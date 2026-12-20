// Demo data for the PromiseKeeper video: an epic per customer promise, stories across two
// sprints and a release in PLAT, and three customer requests in SUP.
// Idempotent: anything whose summary already exists is reused, not created again.
//
// `jira(path, { method, body })` must return parsed JSON (or null for 204) and throw on errors.
// It is injected so the same code runs from Node (scripts/seed-demo.mjs, API token in .env)
// or in a logged-in browser session.

export async function seedDemo({ jira, log = console.log, platKey = 'PLAT', supKey = 'SUP', now = new Date() }) {
  const day = (n) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const send = (path, method, body) => jira(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });

  const me = await jira('/rest/api/3/myself');
  const fields = await jira('/rest/api/3/field');
  const flaggedField = fields.find((f) => f.name === 'Flagged' && /multicheckboxes/.test(f.schema?.custom || ''))?.id;
  const sprintField = fields.find((f) => f.schema?.custom === 'com.pyxis.greenhopper.jira:gh-sprint')?.id;

  const plat = await jira(`/rest/api/3/project/${platKey}`);
  const typeId = (name) => plat.issueTypes.find((t) => t.name === name)?.id;
  const epicType = plat.issueTypes.find((t) => t.hierarchyLevel === 1 && t.name === 'Epic')?.id;
  const storyType = typeId('Story') || typeId('Task');

  // ---- Board, sprints, version ----
  const board = (await jira(`/rest/agile/1.0/board?projectKeyOrId=${platKey}&type=scrum`)).values?.[0];
  if (!board) throw new Error(`No Scrum board found for ${platKey}.`);
  const existingSprints = [];
  for (let startAt = 0; ; startAt += 50) {
    const page = await jira(`/rest/agile/1.0/board/${board.id}/sprint?startAt=${startAt}&maxResults=50`);
    existingSprints.push(...(page.values || []));
    if (page.isLast !== false) break;
  }
  async function sprint(name, start, end, active) {
    let s = existingSprints.find((x) => x.name === name);
    if (!s) {
      s = await send('/rest/agile/1.0/sprint', 'POST', {
        name, originBoardId: board.id, startDate: `${start}T08:00:00.000Z`, endDate: `${end}T16:00:00.000Z`,
        goal: 'PromiseKeeper demo',
      });
      log(`created sprint ${name}`);
    }
    if (active && s.state === 'future') {
      await send(`/rest/agile/1.0/sprint/${s.id}`, 'POST', { state: 'active', startDate: `${start}T08:00:00.000Z`, endDate: `${end}T16:00:00.000Z` });
      log(`started sprint ${name}`);
    }
    return s;
  }
  const s14 = await sprint('Sprint 14', day(-7), day(6), true);
  const s15 = await sprint('Sprint 15', day(7), day(20), false);

  const versions = await jira(`/rest/api/3/project/${platKey}/versions`);
  let v24 = versions.find((v) => v.name === 'v2.4');
  if (!v24) {
    v24 = await send('/rest/api/3/version', 'POST', { name: 'v2.4', projectId: Number(plat.id), releaseDate: day(9), description: 'Harare release' });
    log('created version v2.4');
  }

  // ---- Issues ----
  async function findBySummary(projectKey, summary, extraJql = '') {
    const jql = `project = ${projectKey} AND summary ~ "\\"${summary.replace(/"/g, '')}\\""${extraJql}`;
    const r = await send('/rest/api/3/search/jql', 'POST', { jql, fields: ['summary'], maxResults: 20 });
    return (r.issues || []).find((i) => i.fields.summary === summary) || null;
  }
  async function issue(fieldsIn, extra = {}) {
    // Epics must be the demo's own (labelled); stories must sit under the demo epic.
    const scope = fieldsIn.parent ? ` AND parent = ${fieldsIn.parent.key}` : ' AND labels = promisekeeper-demo';
    const found = await findBySummary(platKey, fieldsIn.summary, scope);
    if (found) return found.key;
    const fieldsOut = { project: { key: platKey }, assignee: { accountId: me.accountId }, ...fieldsIn };
    const created = await send('/rest/api/3/issue', 'POST', { fields: fieldsOut });
    if (extra.sprint) await send(`/rest/agile/1.0/sprint/${extra.sprint.id}/issue`, 'POST', { issues: [created.key] });
    if (extra.flag && flaggedField) {
      await send(`/rest/api/3/issue/${created.key}`, 'PUT', { fields: { [flaggedField]: [{ value: 'Impediment' }] } });
    }
    log(`created ${created.key} ${fieldsIn.summary}`);
    return created.key;
  }
  const epic = (summary, description) =>
    issue({ issuetype: { id: epicType }, summary, description: adf(description), labels: ['promisekeeper-demo'] });
  const story = (parent, summary, extra = {}) =>
    issue({ issuetype: { id: storyType }, parent: { key: parent }, summary, ...(extra.fixVersion ? { fixVersions: [{ id: extra.fixVersion.id }] } : {}) }, extra);

  const bulk = await epic('Bulk export', 'Consignment history export for Acme Logistics (Harare and Bulawayo depots).');
  await story(bulk, 'Export API', { sprint: s14, fixVersion: v24 });
  await story(bulk, 'Export UI', { sprint: s14, fixVersion: v24 });
  await story(bulk, 'CSV formatting (ZiG and USD amounts)', { sprint: s14, fixVersion: v24 });

  const sso = await epic('Single sign-on', 'Azure AD single sign-on for Kalahari Bank before their compliance audit in Harare.');
  await story(sso, 'Azure AD connector', { sprint: s14 });
  await story(sso, 'SSO settings page', { sprint: s15 });

  const settle = await epic('Settlement reporting', 'Daily mobile-money settlement report for Zimtel, in ZiG and USD.');
  await story(settle, 'Daily settlement job', { sprint: s14, flag: true });
  await story(settle, 'Report download');

  // ---- Customer requests in SUP ----
  const desks = await jira('/rest/servicedeskapi/servicedesk?limit=100');
  const desk = (desks.values || []).find((d) => d.projectKey === supKey);
  let requestTypeId = null;
  if (desk) {
    const types = await jira(`/rest/servicedeskapi/servicedesk/${desk.id}/requesttype?limit=100`);
    const t = (types.values || []).find((x) => /request|incident/i.test(x.name)) || types.values?.[0];
    requestTypeId = t?.id || null;
  }
  async function request(summary, description) {
    const found = await findBySummary(supKey, summary);
    if (found) return found.key;
    let key;
    if (desk && requestTypeId) {
      const r = await send('/rest/servicedeskapi/request', 'POST', {
        serviceDeskId: desk.id, requestTypeId, requestFieldValues: { summary, description },
      });
      key = r.issueKey;
    } else {
      const sup = await jira(`/rest/api/3/project/${supKey}`);
      const r = await send('/rest/api/3/issue', 'POST', {
        fields: { project: { key: supKey }, issuetype: { id: sup.issueTypes[0].id }, summary, description: adf(description) },
      });
      key = r.key;
    }
    try {
      await send(`/rest/api/3/issue/${key}/assignee`, 'PUT', { accountId: me.accountId });
    } catch {
      // Not every agent can be assigned in a new service project; the request still works.
    }
    log(`created ${key} ${summary}`);
    return key;
  }
  const supAcme = await request('Acme Logistics: need bulk CSV export of shipments', 'Our Harare and Bulawayo depots need a CSV export of consignment history for month-end reconciliation.');
  const supKalahari = await request('Kalahari Bank: SSO required before audit', 'Our compliance audit in Harare needs staff to sign in with our Azure AD tenant.');
  const supZimtel = await request('Zimtel: daily settlement report', 'We need a daily mobile-money settlement report covering ZiG and USD transactions.');

  return [
    { customer: 'Acme Logistics', commitment: 'Bulk CSV export of consignments for the Harare and Bulawayo depots', promised: day(12), epic: bulk, ticket: supAcme, expected: 'On track (lands on v2.4)' },
    { customer: 'Kalahari Bank', commitment: 'Azure AD single sign-on before the compliance audit in Harare', promised: day(10), epic: sso, ticket: supKalahari, expected: 'At risk (one story in Sprint 15)' },
    { customer: 'Zimtel', commitment: 'Daily mobile-money settlement report in ZiG and USD', promised: day(5), epic: settle, ticket: supZimtel, expected: 'At risk (blocked, one story unscheduled)' },
  ];
}

function adf(text) {
  return { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] };
}

export function printTable(rows, log = console.log) {
  log('\nLog these promises from each SUP ticket\'s "Customer promises" panel:\n');
  log('customer · what was promised · promised date · delivering epic · SUP ticket · expected');
  for (const r of rows) log(`${r.customer} · ${r.commitment} · ${r.promised} · ${r.epic} · ${r.ticket} · ${r.expected}`);
}
