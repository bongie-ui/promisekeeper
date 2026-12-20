import React, { useState } from 'react';
import { Box, Button, Inline, Link, Lozenge, Stack, Strong, Text, User, xcss } from '@forge/react';
import { invoke } from '@forge/bridge';
import { STATUS_META } from '../engine/evaluate.js';
import { formatDate } from '../engine/dates.js';

/** Call a resolver and unwrap { ok, data, error }. */
export async function call(name, payload) {
  const res = await invoke(name, payload);
  if (!res?.ok) throw new Error(res?.error || 'Something went wrong.');
  return res.data;
}

export function StatusLozenge({ status }) {
  const meta = STATUS_META[status] || STATUS_META.ON_TRACK;
  return (
    <Lozenge appearance={meta.appearance} isBold={status === 'BROKEN' || status === 'AT_RISK'}>
      {meta.label}
    </Lozenge>
  );
}

export function IssueLink({ issueKey }) {
  if (!issueKey) return <Text>—</Text>;
  return <Link href={`/browse/${issueKey}`}>{issueKey}</Link>;
}

export function when(iso) {
  if (!iso) return '';
  return `${formatDate(iso.slice(0, 10))}, ${iso.slice(11, 16)} UTC`;
}

const CAUSE = {
  created: 'logged',
  manual: 'manual re-check',
  scheduled: 'hourly check',
  'issue-updated': 'issue changed',
  withdrawn: 'withdrawn',
};

export function History({ history }) {
  if (!history?.length) return <Text size="small">No changes yet.</Text>;
  return (
    <Stack space="space.100">
      {history.map((h, i) => (
        <Stack key={`${h.at}-${i}`} space="space.025">
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Text size="small" color="color.text.subtlest">
              {when(h.at)}
            </Text>
            {h.from ? <StatusLozenge status={h.from} /> : null}
            {h.from ? <Text size="small">→</Text> : null}
            <StatusLozenge status={h.to} />
            <Text size="small" color="color.text.subtlest">
              {CAUSE[h.cause] || h.cause || ''}
            </Text>
            {h.by ? <User accountId={h.by} /> : null}
          </Inline>
          {h.change ? <Text size="small">Change: {h.change}</Text> : null}
          {h.reason ? <Text size="small">{h.reason}</Text> : null}
        </Stack>
      ))}
    </Stack>
  );
}

const card = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius',
  padding: 'space.150',
});

const cardAlert = xcss({
  borderColor: 'color.border.warning',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius',
  padding: 'space.150',
});

const cardDanger = xcss({
  borderColor: 'color.border.danger',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius',
  padding: 'space.150',
});

/** One promise, with its evidence and actions. */
export function PromiseCard({ promise, onChanged, showDelivering = true }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [showHistory, setShowHistory] = useState(false);
  const ev = promise.evaluation || {};

  const act = async (name) => {
    setBusy(true);
    setError(null);
    try {
      await call(name, { id: promise.id });
      await onChanged?.();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const style = promise.status === 'BROKEN' || promise.status === 'KEPT_LATE' ? cardDanger : promise.status === 'AT_RISK' ? cardAlert : card;
  const open = STATUS_META[promise.status]?.open;

  return (
    <Box xcss={style}>
      <Stack space="space.075">
        <Inline spread="space-between" alignBlock="center" space="space.100">
          <Text>
            <Strong>{promise.customer}</Strong>
          </Text>
          <StatusLozenge status={promise.status} />
        </Inline>
        <Text>{promise.commitment}</Text>
        <Text size="small">
          Promised {formatDate(promise.dueDate)} · Forecast {ev.forecastDate ? formatDate(ev.forecastDate) : 'none'}
        </Text>
        {(ev.reasons || []).slice(0, 3).map((r, i) => (
          <Text key={i} size="small" color={i === 0 ? 'color.text' : 'color.text.subtle'}>
            {r}
          </Text>
        ))}
        <Inline space="space.100" alignBlock="center" shouldWrap>
          {showDelivering ? (
            <Text size="small">
              Delivered by <IssueLink issueKey={promise.deliveringIssueKey} />
            </Text>
          ) : null}
          <Text size="small">Owner</Text>
          {promise.ownerAccountId ? <User accountId={promise.ownerAccountId} /> : <Text size="small">none</Text>}
        </Inline>
        <Inline space="space.100" shouldWrap>
          {open ? (
            <Button spacing="compact" onClick={() => act('recheckPromise')} isDisabled={busy}>
              Re-check
            </Button>
          ) : null}
          <Button spacing="compact" appearance="subtle" onClick={() => setShowHistory(!showHistory)}>
            {showHistory ? 'Hide history' : `History (${promise.history?.length || 0})`}
          </Button>
          {open ? (
            <Button spacing="compact" appearance="subtle" onClick={() => act('withdrawPromise')} isDisabled={busy}>
              Withdraw
            </Button>
          ) : null}
        </Inline>
        {showHistory ? <History history={promise.history} /> : null}
        {error ? (
          <Text size="small" color="color.text.danger">
            {error}
          </Text>
        ) : null}
      </Stack>
    </Box>
  );
}
