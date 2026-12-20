// npm run seed: creates the demo epics, sprints, release and customer requests.
// Reads JIRA_SITE, JIRA_EMAIL, JIRA_API_TOKEN, PLAT_KEY, SUP_KEY from .env. Never prints the token.

import { readFileSync, existsSync } from 'node:fs';
import { seedDemo, printTable } from './seed-core.mjs';

function loadEnv(path = new URL('../.env', import.meta.url)) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

loadEnv();
const { JIRA_SITE, JIRA_EMAIL, JIRA_API_TOKEN, PLAT_KEY = 'PLAT', SUP_KEY = 'SUP' } = process.env;
const missing = ['JIRA_SITE', 'JIRA_EMAIL', 'JIRA_API_TOKEN'].filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Missing in .env: ${missing.join(', ')}`);
  process.exit(1);
}

const site = JIRA_SITE.replace(/\/+$/, '');
const auth = `Basic ${Buffer.from(`${JIRA_EMAIL}:${JIRA_API_TOKEN}`).toString('base64')}`;

async function jira(path, { method = 'GET', body } = {}) {
  const res = await fetch(site + path, {
    method,
    headers: { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' },
    body,
  });
  if (res.status === 204) return null;
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

const rows = await seedDemo({ jira, platKey: PLAT_KEY, supKey: SUP_KEY });
printTable(rows);
