// Thin Jira REST client. Turns raw issues into the "work" shape the engine expects.

import api, { route } from '@forge/api';
import { getMeta, setMeta } from './store.js';

export const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;
const FIELD_CACHE_MS = 6 * 60 * 60 * 1000;
const BASE_FIELDS = ['summary', 'status', 'duedate', 'fixVersions', 'resolutiondate', 'parent', 'issuetype', 'assignee', 'project'];

export class JiraError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function call(path, options = {}) {
  const res = await api.asApp().requestJira(path, {
    ...options,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  if (res.status === 204) return null;
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) {
    const detail = body?.errorMessages?.join(' ') || JSON.stringify(body?.errors || body || '');
    throw new JiraError(`Jira ${res.status}: ${detail}`.slice(0, 400), res.status);
  }
  return body;
}

/** Find the site's Sprint and Flagged custom field ids (they differ between sites). */
export async function getFieldIds() {
  const cached = await getMeta('fields');
  if (cached && Date.now() - cached.at < FIELD_CACHE_MS) return cached;
  const fields = await call(route`/rest/api/3/field`);
  const sprint = fields.find((f) => f.schema?.custom === 'com.pyxis.greenhopper.jira:gh-sprint');
  const flagged = fields.find((f) => f.name === 'Flagged' && f.custom);
  const ids = { sprint: sprint?.id || null, flagged: flagged?.id || null, at: Date.now() };
  await setMeta('fields', ids);
  return ids;
}

function pickSprint(value) {
  const sprints = Array.isArray(value) ? value : [];
  const open = sprints.filter((s) => s && s.state !== 'closed');
  return open.find((s) => s.state === 'active') || open[0] || null;
}

export function toWork(issue, fieldIds) {
  const f = issue.fields || {};
  const sprint = fieldIds.sprint ? pickSprint(f[fieldIds.sprint]) : null;
  const flaggedValue = fieldIds.flagged ? f[fieldIds.flagged] : null;
  return {
    key: issue.key,
    id: issue.id,
    summary: f.summary || '',
    statusName: f.status?.name || '',
    statusCategory: f.status?.statusCategory?.key || 'new',
    resolutionDate: f.resolutiondate || null,
    dueDate: f.duedate || null,
    fixVersions: (f.fixVersions || []).map((v) => ({ name: v.name, releaseDate: v.releaseDate || null, released: !!v.released })),
    sprint: sprint ? { name: sprint.name, state: sprint.state, endDate: sprint.endDate || null } : null,
    flagged: Array.isArray(flaggedValue) ? flaggedValue.length > 0 : !!flaggedValue,
    issueType: f.issuetype?.name || '',
    hierarchyLevel: f.issuetype?.hierarchyLevel ?? 0,
    parentKey: f.parent?.key || null,
    assigneeId: f.assignee?.accountId || null,
    projectKey: f.project?.key || null,
  };
}

function fieldList(fieldIds) {
  return [...BASE_FIELDS, fieldIds.sprint, fieldIds.flagged].filter(Boolean);
}

/** Load an issue as "work". Returns null when the issue doesn't exist or the app can't see it. */
export async function loadWork(issueKey, { withChildren = true } = {}) {
  if (!ISSUE_KEY.test(issueKey || '')) return null;
  const fieldIds = await getFieldIds();
  const fields = fieldList(fieldIds).join(',');
  let issue;
  try {
    issue = await call(route`/rest/api/3/issue/${issueKey}?fields=${fields}`);
  } catch (e) {
    if (e.status === 404 || e.status === 403) return null;
    throw e;
  }
  const work = toWork(issue, fieldIds);
  if (withChildren && work.hierarchyLevel >= 1) {
    const result = await call(route`/rest/api/3/search/jql`, {
      method: 'POST',
      body: JSON.stringify({ jql: `parent = "${issueKey}" ORDER BY key ASC`, fields: fieldList(fieldIds), maxResults: 100 }),
    });
    const children = (result?.issues || []).map((i) => toWork(i, fieldIds));
    work.children = children;
    work.childrenTotal = children.length;
  }
  return work;
}

export async function getParentKey(issueKey) {
  if (!ISSUE_KEY.test(issueKey || '')) return null;
  try {
    const issue = await call(route`/rest/api/3/issue/${issueKey}?fields=parent`);
    return issue?.fields?.parent?.key || null;
  } catch {
    return null;
  }
}

/** Add a comment. On Jira Service Management requests it is marked internal so customers never see it. */
export async function addInternalComment(issueKey, adfBody) {
  return call(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    body: JSON.stringify({
      body: adfBody,
      properties: [{ key: 'sd.public.comment', value: { internal: true } }],
    }),
  });
}

// ---- Used by the sample-data loader ----

export async function getStandardIssueType(projectKey) {
  const project = await call(route`/rest/api/3/project/${projectKey}`);
  const types = (project?.issueTypes || []).filter((t) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
  return types.find((t) => t.name === 'Task') || types.find((t) => t.name === 'Story') || types[0] || null;
}

export async function createIssue({ projectKey, issueTypeId, summary, dueDate }) {
  const fields = { project: { key: projectKey }, issuetype: { id: issueTypeId }, summary };
  try {
    return await call(route`/rest/api/3/issue`, { method: 'POST', body: JSON.stringify({ fields: { ...fields, duedate: dueDate } }) });
  } catch (e) {
    if (e.status !== 400) throw e;
    // The project's create screen may not include Due date. Create without it.
    const created = await call(route`/rest/api/3/issue`, { method: 'POST', body: JSON.stringify({ fields }) });
    created.dueDateSkipped = true;
    return created;
  }
}

/** Assign an issue. Returns false if Jira refuses (e.g. the user can't be assigned in that project). */
export async function assignIssue(issueKey, accountId) {
  if (!accountId) return false;
  try {
    await call(route`/rest/api/3/issue/${issueKey}/assignee`, { method: 'PUT', body: JSON.stringify({ accountId }) });
    return true;
  } catch {
    return false;
  }
}

export async function transitionToDone(issueKey) {
  const data = await call(route`/rest/api/3/issue/${issueKey}/transitions`);
  const done = (data?.transitions || []).find((t) => t.to?.statusCategory?.key === 'done');
  if (!done) return false;
  await call(route`/rest/api/3/issue/${issueKey}/transitions`, { method: 'POST', body: JSON.stringify({ transition: { id: done.id } }) });
  return true;
}
