// Storage on Forge KVS. Data never leaves Atlassian.
//
// promise:<id>       -> the promise record
// issue:<ISSUE-KEY>  -> ids of promises that reference that issue (made on it or delivered by it)
// meta:parents       -> issue keys of delivering work that has children (epics),
//                       so a change to any child re-checks the parent's promises

import { kvs, WhereConditions } from '@forge/kvs';

const PROMISE = 'promise:';
const ISSUE = 'issue:';
const PARENTS = 'meta:parents';

export async function getPromise(id) {
  return (await kvs.get(PROMISE + id)) || null;
}

export async function savePromise(promise) {
  await kvs.set(PROMISE + promise.id, promise);
  return promise;
}

export async function removePromise(promise) {
  await kvs.delete(PROMISE + promise.id);
  for (const key of new Set([promise.sourceIssueKey, promise.deliveringIssueKey].filter(Boolean))) {
    await unindex(key, promise.id);
  }
}

export async function listPromises() {
  const out = [];
  let cursor;
  do {
    let query = kvs.query().where('key', WhereConditions.beginsWith(PROMISE)).limit(100);
    if (cursor) query = query.cursor(cursor);
    const page = await query.getMany();
    for (const r of page.results) out.push(r.value);
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}

export async function promiseIdsForIssue(issueKey) {
  if (!issueKey) return [];
  return (await kvs.get(ISSUE + issueKey)) || [];
}

export async function getPromisesByIds(ids) {
  const out = [];
  for (const id of new Set(ids)) {
    const p = await getPromise(id);
    if (p) out.push(p);
  }
  return out;
}

export async function index(issueKey, id) {
  if (!issueKey) return;
  const ids = await promiseIdsForIssue(issueKey);
  if (!ids.includes(id)) await kvs.set(ISSUE + issueKey, [...ids, id]);
}

async function unindex(issueKey, id) {
  const ids = (await promiseIdsForIssue(issueKey)).filter((x) => x !== id);
  if (ids.length) await kvs.set(ISSUE + issueKey, ids);
  else await kvs.delete(ISSUE + issueKey);
}

export async function watchedParents() {
  return (await kvs.get(PARENTS)) || [];
}

export async function watchParent(issueKey) {
  const keys = await watchedParents();
  if (!keys.includes(issueKey)) await kvs.set(PARENTS, [...keys, issueKey]);
}

export async function getMeta(name) {
  return (await kvs.get(`meta:${name}`)) || null;
}

export async function setMeta(name, value) {
  await kvs.set(`meta:${name}`, value);
}
