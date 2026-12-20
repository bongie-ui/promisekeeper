import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Label,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Strong,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  Textfield,
  Toggle,
  User,
  xcss,
} from '@forge/react';
import { STATUS_META } from '../engine/evaluate.js';
import { formatDate } from '../engine/dates.js';
import { call, IssueLink, PromiseCard, StatusLozenge, when } from './shared.jsx';

const tileBase = { padding: 'space.200', borderRadius: 'border.radius.200' };
const tiles = {
  neutral: xcss({ ...tileBase, backgroundColor: 'color.background.neutral' }),
  warning: xcss({ ...tileBase, backgroundColor: 'color.background.warning' }),
  danger: xcss({ ...tileBase, backgroundColor: 'color.background.danger' }),
  success: xcss({ ...tileBase, backgroundColor: 'color.background.success' }),
};
const panel = xcss({ paddingBlockStart: 'space.200' });

function Tile({ label, value, tone = 'neutral', hint }) {
  return (
    <Box xcss={tiles[tone]}>
      <Stack space="space.050">
        <Text size="small" color="color.text.subtle">
          {label}
        </Text>
        <Heading size="large">{String(value)}</Heading>
        {hint ? (
          <Text size="small" color="color.text.subtlest">
            {hint}
          </Text>
        ) : null}
      </Stack>
    </Box>
  );
}

const STATUS_OPTIONS = ['AT_RISK', 'BROKEN', 'NO_PLAN', 'ON_TRACK', 'KEPT', 'KEPT_LATE', 'WITHDRAWN'].map((s) => ({
  label: STATUS_META[s].label,
  value: s,
}));

function PromisesTab({ data, reload, onSetup }) {
  const [customer, setCustomer] = useState(null);
  const [status, setStatus] = useState(null);
  const [openOnly, setOpenOnly] = useState(false);
  const [selectedId, setSelectedId] = useState(null);

  const customerOptions = data.customers.map((c) => ({ label: c.customer, value: c.customer }));
  const rows = useMemo(
    () =>
      data.promises.filter(
        (p) =>
          (!customer || p.customer === customer.value) &&
          (!status || p.status === status.value) &&
          (!openOnly || STATUS_META[p.status]?.open) &&
          (status?.value === 'WITHDRAWN' || p.status !== 'WITHDRAWN')
      ),
    [data, customer, status, openOnly]
  );
  const selected = data.promises.find((p) => p.id === selectedId);

  const head = {
    cells: [
      { key: 'status', content: 'Status', isSortable: true },
      { key: 'customer', content: 'Customer', isSortable: true },
      { key: 'promise', content: 'Promise' },
      { key: 'due', content: 'Promised', isSortable: true },
      { key: 'forecast', content: 'Forecast', isSortable: true },
      { key: 'work', content: 'Delivered by' },
      { key: 'owner', content: 'Promise owner' },
      { key: 'more', content: '' },
    ],
  };
  const tableRows = rows.map((p) => ({
    key: p.id,
    cells: [
      { key: String(STATUS_META[p.status]?.severity ?? 0).padStart(2, '0'), content: <StatusLozenge status={p.status} /> },
      { key: p.customer, content: <Text>{p.customer}</Text> },
      { key: p.commitment, content: <Text>{p.commitment}</Text> },
      { key: p.dueDate, content: <Text>{formatDate(p.dueDate)}</Text> },
      {
        key: p.evaluation?.forecastDate || '9999',
        content: <Text>{p.evaluation?.forecastDate ? formatDate(p.evaluation.forecastDate) : '—'}</Text>,
      },
      { key: p.deliveringIssueKey, content: <IssueLink issueKey={p.deliveringIssueKey} /> },
      { key: p.ownerAccountId || '', content: p.ownerAccountId ? <User accountId={p.ownerAccountId} /> : <Text>—</Text> },
      {
        key: 'more',
        content: (
          <Button spacing="compact" appearance="subtle" onClick={() => setSelectedId(selectedId === p.id ? null : p.id)}>
            {selectedId === p.id ? 'Close' : 'Details'}
          </Button>
        ),
      },
    ],
  }));

  if (!data.promises.some((p) => p.status !== 'WITHDRAWN')) {
    return (
      <Stack space="space.200" alignInline="center">
        <EmptyState
          header="No customer promises yet"
          description="PromiseKeeper links each promise you make to a customer to the Jira work that delivers it, and warns the promise owner when that work slips."
        />
        <Button appearance="primary" onClick={onSetup}>
          Load sample data
        </Button>
      </Stack>
    );
  }

  return (
    <Stack space="space.200">
      <Inline space="space.200" alignBlock="end" shouldWrap>
        <Stack space="space.050">
          <Label labelFor="pk-filter-customer">Customer</Label>
          <Select
            id="pk-filter-customer"
            options={customerOptions}
            value={customer}
            onChange={(v) => setCustomer(v || null)}
            isClearable
            placeholder="All customers"
          />
        </Stack>
        <Stack space="space.050">
          <Label labelFor="pk-filter-status">Status</Label>
          <Select
            id="pk-filter-status"
            options={STATUS_OPTIONS}
            value={status}
            onChange={(v) => setStatus(v || null)}
            isClearable
            placeholder="All statuses"
          />
        </Stack>
        <Inline space="space.050" alignBlock="center">
          <Toggle id="pk-open-only" label="Open promises only" isChecked={openOnly} onChange={() => setOpenOnly(!openOnly)} />
          <Label labelFor="pk-open-only">Open promises only</Label>
        </Inline>
      </Inline>

      {selected ? (
        <Stack space="space.100">
          <PromiseCard
            promise={selected}
            onChanged={reload}
          />
          <Text size="small">
            Made on <IssueLink issueKey={selected.sourceIssueKey} /> · logged {when(selected.createdAt)}
          </Text>
        </Stack>
      ) : null}

      <DynamicTable
        head={head}
        rows={tableRows}
        rowsPerPage={15}
        defaultSortKey="status"
        defaultSortOrder="DESC"
        emptyView={<Text>No promises match these filters. Log one from any Jira issue, or load the sample data.</Text>}
      />
    </Stack>
  );
}

function CustomersTab({ data }) {
  const head = {
    cells: [
      { key: 'customer', content: 'Customer', isSortable: true },
      { key: 'worst', content: 'Worst open status', isSortable: true },
      { key: 'open', content: 'Open', isSortable: true },
      { key: 'risk', content: 'At risk', isSortable: true },
      { key: 'broken', content: 'Broken', isSortable: true },
      { key: 'rate', content: 'Kept on time', isSortable: true },
      { key: 'next', content: 'Next promise due', isSortable: true },
    ],
  };
  const rows = data.customers.map((c) => ({
    key: c.customer,
    cells: [
      { key: c.customer, content: <Text><Strong>{c.customer}</Strong></Text> },
      { key: String(STATUS_META[c.worst]?.severity ?? 0), content: <StatusLozenge status={c.worst} /> },
      { key: c.open, content: <Text>{String(c.open)}</Text> },
      { key: c.counts.AT_RISK, content: <Text>{String(c.counts.AT_RISK)}</Text> },
      { key: c.counts.BROKEN, content: <Text>{String(c.counts.BROKEN)}</Text> },
      { key: c.reliability ?? -1, content: <Text>{c.reliability === null ? '—' : `${c.reliability}%`}</Text> },
      { key: c.nextDue || '9999', content: <Text>{c.nextDue ? formatDate(c.nextDue) : '—'}</Text> },
    ],
  }));
  return (
    <Stack space="space.150">
      <Text color="color.text.subtle">
        Kept on time = promises delivered on or before the promised date, out of every promise that was delivered or is
        already overdue.
      </Text>
      <DynamicTable head={head} rows={rows} rowsPerPage={20} emptyView={<Text>No customers yet.</Text>} />
    </Stack>
  );
}

function SetupTab({ reload }) {
  const [projectKey, setProjectKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const run = async (fn) => {
    setBusy(true);
    setMessage(null);
    try {
      setMessage({ appearance: 'success', ...(await fn()) });
      await reload();
    } catch (e) {
      setMessage({ appearance: 'error', title: 'That didn’t work', lines: [e.message] });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading size="small">How PromiseKeeper works</Heading>
        <Text>1. On any Jira or Jira Service Management ticket, open “Customer promises” and log what was promised, to whom, by when, and which Jira work delivers it.</Text>
        <Text>2. PromiseKeeper forecasts delivery from the fix version release date, the sprint end date, the due date, and every story under an epic. It also flags blocked or unstarted work.</Text>
        <Text>3. It re-checks whenever that work changes, and every hour. When a promise gets worse, it posts an internal comment that @mentions the owner. Customers never see it.</Text>
        <Text>4. Ask the PromiseKeeper agent in Rovo: “What have we promised Acme?” or “Draft an honest update for Kalahari Bank.”</Text>
      </Stack>

      <Stack space="space.100">
        <Heading size="small">Try it with sample data</Heading>
        <Text>
          Creates four tasks in the project you choose, then logs a promise on each: one on track, one at risk, one broken and
          one kept.
        </Text>
        <Inline space="space.100" alignBlock="end">
          <Stack space="space.050">
            <Label labelFor="pk-project">Project key</Label>
            <Textfield id="pk-project" placeholder="e.g. PLAT" defaultValue="" onChange={(e) => setProjectKey(e.target.value)} />
          </Stack>
          <Button
            appearance="primary"
            isDisabled={busy || !projectKey}
            onClick={() =>
              run(async () => {
                const r = await call('loadSampleData', { projectKey });
                return {
                  title: `Created ${r.created.length} sample promises`,
                  lines: [...r.created.map((c) => `${c.issueKey} → ${c.customer}: ${STATUS_META[c.status]?.label}`), ...r.warnings],
                };
              })
            }
          >
            Load sample data
          </Button>
          <Button
            appearance="subtle"
            isDisabled={busy}
            onClick={() =>
              run(async () => {
                const r = await call('removeSampleData', {});
                return { title: `Removed ${r.removed} sample promises`, lines: ['The sample Jira tasks are still there. Delete them in Jira if you like.'] };
              })
            }
          >
            Remove sample promises
          </Button>
        </Inline>
      </Stack>

      <Stack space="space.100">
        <Heading size="small">Re-check now</Heading>
        <Text>PromiseKeeper checks every hour on its own. Use this after changing sprint or release dates.</Text>
        <Inline>
          <Button
            isDisabled={busy}
            onClick={() =>
              run(async () => {
                const r = await call('recheckAll', {});
                return { title: `Checked ${r.checked} open promises`, lines: [`${r.changed} changed status.`] };
              })
            }
          >
            Re-check all promises
          </Button>
        </Inline>
      </Stack>

      {busy ? <Spinner label="Working" /> : null}
      {message ? (
        <SectionMessage appearance={message.appearance} title={message.title}>
          <Stack space="space.050">
            {(message.lines || []).map((l, i) => (
              <Text key={i}>{l}</Text>
            ))}
          </Stack>
        </SectionMessage>
      ) : null}
    </Stack>
  );
}

function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState(0);

  const load = useCallback(async () => {
    try {
      setData(await call('getLedger', {}));
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (error) {
    return (
      <SectionMessage appearance="error" title="PromiseKeeper couldn't load the ledger">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (!data) return <Spinner label="Loading the Promise Ledger" />;

  const { summary } = data;
  const c = summary.counts;

  return (
    <Stack space="space.300">
      <Stack space="space.050">
        <Text color="color.text.subtle">
          Every promise your teams have made to customers, checked against the Jira work that has to deliver it.
          {data.lastChecked ? ` Last checked ${when(data.lastChecked)}.` : ''}
        </Text>
        <Text size="small" color="color.text.subtlest">
          Open, at risk and broken count promises not yet delivered. Kept on time is the share delivered by the promised date.
        </Text>
      </Stack>

      <Inline space="space.200" shouldWrap>
        <Tile label="Open promises" value={summary.open} hint={`${summary.total} in total`} />
        <Tile label="At risk" value={c.AT_RISK + c.NO_PLAN} tone={c.AT_RISK ? 'warning' : 'neutral'} hint={c.NO_PLAN ? `${c.NO_PLAN} not scheduled yet` : 'forecast misses the date'} />
        <Tile label="Broken" value={c.BROKEN} tone={c.BROKEN ? 'danger' : 'neutral'} hint="overdue, not delivered" />
        <Tile
          label="Kept on time"
          value={summary.reliability === null ? '—' : `${summary.reliability}%`}
          tone={summary.reliability !== null && summary.reliability >= 80 ? 'success' : 'neutral'}
          hint={`${c.KEPT} kept · ${c.KEPT_LATE} late · ${c.BROKEN} broken`}
        />
      </Inline>

      <Tabs id="pk-tabs" selected={tab} onChange={(i) => setTab(i)}>
        <TabList>
          <Tab>Promises</Tab>
          <Tab>Customers</Tab>
          <Tab>Setup and sample data</Tab>
        </TabList>
        <TabPanel>
          <Box xcss={panel}>
            <PromisesTab data={data} reload={load} onSetup={() => setTab(2)} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={panel}>
            <CustomersTab data={data} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={panel}>
            <SetupTab reload={load} />
          </Box>
        </TabPanel>
      </Tabs>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
