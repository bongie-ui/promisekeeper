export const jira = { issues: new Map(), comments: [], nextId: 100, calls: 0 };
globalThis.__jira = jira;
export function route(strings, ...vals) { return strings.reduce((a, s, i) => a + s + (i < vals.length ? encodeURIComponent(vals[i]) : ''), ''); }
const SPRINT = 'customfield_10020', FLAG = 'customfield_10021';
function issueJson(i) { return { id: String(i.id), key: i.key, fields: { summary: i.summary, status: { name: i.status, statusCategory: { key: i.cat } }, duedate: i.duedate || null, fixVersions: i.fixVersions || [], resolutiondate: i.resolutiondate || null, parent: i.parent ? { key: i.parent } : undefined, issuetype: { name: i.type, hierarchyLevel: i.type === 'Epic' ? 1 : 0 }, assignee: null, project: { key: i.key.split('-')[0] }, [SPRINT]: i.sprint ? [i.sprint] : null, [FLAG]: i.flagged ? [{ value: 'Impediment' }] : null } }; }
const res = (status, body) => ({ status, ok: status < 300, text: async () => (body === undefined ? '' : JSON.stringify(body)) });
async function requestJira(path, opts = {}) {
  jira.calls++;
  const method = opts.method || 'GET';
  const body = opts.body ? JSON.parse(opts.body) : null;
  const [p, qs] = path.split('?');
  if (p === '/rest/api/3/field') return res(200, [{ id: SPRINT, name: 'Sprint', custom: true, schema: { custom: 'com.pyxis.greenhopper.jira:gh-sprint' } }, { id: FLAG, name: 'Flagged', custom: true, schema: { custom: 'x' } }]);
  if (p === '/rest/api/3/search/jql') { const parent = body.jql.match(/parent = "([^"]+)"/)[1]; return res(200, { issues: [...jira.issues.values()].filter(i => i.parent === parent).map(issueJson) }); }
  let m;
  if ((m = p.match(/^\/rest\/api\/3\/issue\/([^/]+)\/comment$/))) { const key = decodeURIComponent(m[1]); if (!jira.issues.has(key)) return res(404, { errorMessages: ['no'] }); jira.comments.push({ key, body }); return res(201, { id: String(jira.comments.length) }); }
  if ((m = p.match(/^\/rest\/api\/3\/issue\/([^/]+)\/transitions$/))) { const key = decodeURIComponent(m[1]); if (method === 'GET') return res(200, { transitions: [{ id: '31', name: 'Done', to: { statusCategory: { key: 'done' } } }] }); const i = jira.issues.get(key); i.status = 'Done'; i.cat = 'done'; i.resolutiondate = new Date().toISOString(); return res(204); }
  if ((m = p.match(/^\/rest\/api\/3\/issue\/([^/]+)$/)) && method === 'GET') { const key = decodeURIComponent(m[1]); const i = jira.issues.get(key); return i ? res(200, issueJson(i)) : res(404, { errorMessages: ['Issue does not exist'] }); }
  if (p === '/rest/api/3/issue' && method === 'POST') { if (jira.rejectDueDate && body.fields.duedate) return res(400, { errors: { duedate: 'not on screen' } }); const proj = body.fields.project.key; const key = `${proj}-${jira.nextId++}`; jira.issues.set(key, { id: jira.nextId, key, summary: body.fields.summary, status: 'To Do', cat: 'new', type: 'Task', duedate: body.fields.duedate }); return res(201, { id: '1', key }); }
  if ((m = p.match(/^\/rest\/api\/3\/project\/([^/]+)$/))) return res(200, { issueTypes: [{ id: '10001', name: 'Epic', subtask: false, hierarchyLevel: 1 }, { id: '10002', name: 'Task', subtask: false, hierarchyLevel: 0 }, { id: '10003', name: 'Subtask', subtask: true, hierarchyLevel: -1 }] });
  return res(404, { errorMessages: [`mock: no route ${method} ${path}`] });
}
export default { asApp: () => ({ requestJira }) };
