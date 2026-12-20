import React, { useEffect, useState } from 'react';
import { Box, Button, DatePicker, Inline, Label, Link, Lozenge, Stack, Strong, Text, Textfield, User, xcss } from '@forge/react';
import { invoke, rovo } from '@forge/bridge';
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
  renegotiated: 'after renegotiation',
};

export function History({ history }) {
  if (!history?.length) return <Text size="small">No changes yet.</Text>;
  return (
    <Stack space="space.100">
      {history.map((h, i) =>
        h.type === 'renegotiated' ? (
          <Stack key={`${h.at}-${i}`} space="space.025">
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Text size="small" color="color.text.subtlest">
                {when(h.at)}
              </Text>
              <Text size="small">
                <Strong>Renegotiated</Strong> {formatDate(h.from)} → {formatDate(h.to)}
              </Text>
              {h.by ? <User accountId={h.by} /> : null}
            </Inline>
            {h.note ? <Text size="small">Note: {h.note}</Text> : null}
          </Stack>
        ) : (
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
        )
      )}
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

// Rovo may be off on a site: check once per page, and only show the button when it's on.
let rovoEnabled = null;
function useRovoEnabled() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    if (!rovoEnabled) rovoEnabled = rovo.isEnabled().catch(() => false);
    let live = true;
    rovoEnabled.then((v) => live && setEnabled(!!v));
    return () => {
      live = false;
    };
  }, []);
  return enabled;
}

function askPromiseKeeper(promise) {
  return rovo.open({
    type: 'forge',
    agentName: 'PromiseKeeper',
    agentKey: 'promisekeeper-agent',
    prompt: `Draft an honest update for ${promise.customer} about "${promise.commitment}"`,
  });
}

/** One promise, with its evidence and actions. */
export function PromiseCard({ promise, onChanged, showDelivering = true }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [showHistory, setShowHistory] = useState(false);
  const [renegotiating, setRenegotiating] = useState(false);
  const rovoOn = useRovoEnabled();
  const [newDate, setNewDate] = useState('');
  const [note, setNote] = useState('');
  const ev = promise.evaluation || {};

  const saveRenegotiation = async () => {
    setBusy(true);
    setError(null);
    try {
      await call('renegotiatePromise', { id: promise.id, newDueDate: newDate, note });
      setRenegotiating(false);
      await onChanged?.();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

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
        {promise.originalDueDate && promise.originalDueDate !== promise.dueDate ? (
          <Text size="small" color="color.text.subtle">
            Originally promised {formatDate(promise.originalDueDate)}, renegotiated to {formatDate(promise.dueDate)}
          </Text>
        ) : null}
        {(ev.reasons || []).slice(0, 3).map((r, i) => (
          <Text key={i} size="small" color={i === 0 ? 'color.text' : 'color.text.subtle'}>
            {r}
          </Text>
        ))}
        {showDelivering ? (
          <Text size="small">
            Delivered by <IssueLink issueKey={promise.deliveringIssueKey} />
          </Text>
        ) : null}
        <Inline space="space.100" alignBlock="center">
          <Text size="small">Promise owner</Text>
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
          {rovoOn && (promise.status === 'AT_RISK' || promise.status === 'BROKEN') ? (
            <Button spacing="compact" appearance="subtle" onClick={() => askPromiseKeeper(promise).catch((e) => setError(e.message))}>
              Ask PromiseKeeper
            </Button>
          ) : null}
          {open ? (
            <Button spacing="compact" appearance="subtle" onClick={() => setRenegotiating(!renegotiating)} isDisabled={busy}>
              Renegotiate
            </Button>
          ) : null}
          {open ? (
            <Button spacing="compact" appearance="subtle" onClick={() => act('withdrawPromise')} isDisabled={busy}>
              Withdraw
            </Button>
          ) : null}
        </Inline>
        {renegotiating ? (
          <Stack space="space.100">
            <Text size="small">Record the new date the customer agreed to. The original date stays in the history.</Text>
            <Stack space="space.050">
              <Label labelFor={`pk-new-${promise.id}`}>New promised date</Label>
              <DatePicker id={`pk-new-${promise.id}`} value={newDate} placeholder="Pick the agreed date" onChange={(v) => setNewDate(v || '')} />
            </Stack>
            <Stack space="space.050">
              <Label labelFor={`pk-note-${promise.id}`}>Note (optional)</Label>
              <Textfield id={`pk-note-${promise.id}`} defaultValue="" placeholder="e.g. Agreed on a call with their IT lead" onChange={(e) => setNote(e.target.value)} />
            </Stack>
            <Inline space="space.100">
              <Button spacing="compact" appearance="primary" onClick={saveRenegotiation} isDisabled={busy || !newDate}>
                Save new date
              </Button>
              <Button spacing="compact" appearance="subtle" onClick={() => setRenegotiating(false)}>
                Cancel
              </Button>
            </Inline>
          </Stack>
        ) : null}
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
