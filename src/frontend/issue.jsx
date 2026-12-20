import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  DatePicker,
  Inline,
  Label,
  RequiredAsterisk,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  TextArea,
  Textfield,
  UserPicker,
  useProductContext,
} from '@forge/react';
import { call, PromiseCard } from './shared.jsx';

function PromiseForm({ issueKey, accountId, onSaved, onCancel }) {
  const [customer, setCustomer] = useState('');
  const [commitment, setCommitment] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [deliveringIssueKey, setDeliveringIssueKey] = useState(issueKey);
  const [ownerAccountId, setOwnerAccountId] = useState(accountId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await call('createPromise', { customer, commitment, dueDate, deliveringIssueKey, sourceIssueKey: issueKey, ownerAccountId });
      await onSaved();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack space="space.150">
      <Text>
        <Strong>Log a customer promise</Strong>
      </Text>
      <Stack space="space.050">
        <Label labelFor="pk-customer">
          Customer
          <RequiredAsterisk />
        </Label>
        <Textfield id="pk-customer" placeholder="e.g. Acme Logistics" defaultValue="" onChange={(e) => setCustomer(e.target.value)} />
      </Stack>
      <Stack space="space.050">
        <Label labelFor="pk-commitment">
          What was promised
          <RequiredAsterisk />
        </Label>
        <TextArea
          id="pk-commitment"
          placeholder="e.g. Bulk CSV export of shipment history"
          defaultValue=""
          onChange={(e) => setCommitment(e.target.value)}
        />
      </Stack>
      <Stack space="space.050">
        <Label labelFor="pk-due">
          Promised date
          <RequiredAsterisk />
        </Label>
        <DatePicker id="pk-due" value={dueDate} placeholder="Pick the promised date" onChange={(v) => setDueDate(v || '')} />
      </Stack>
      <Stack space="space.050">
        <Label labelFor="pk-delivering">
          Jira work that delivers it
          <RequiredAsterisk />
        </Label>
        <Textfield
          id="pk-delivering"
          placeholder="e.g. PLAT-12 (an epic or a story)"
          defaultValue={issueKey}
          onChange={(e) => setDeliveringIssueKey(e.target.value)}
        />
        <Text size="small" color="color.text.subtlest">
          Use an epic if several stories deliver the promise. PromiseKeeper watches every story under it.
        </Text>
      </Stack>
      <UserPicker
        label="Promise owner (gets the alerts)"
        name="owner"
        defaultValue={accountId}
        onChange={(user) => setOwnerAccountId(user?.id || null)}
      />
      {error ? (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}
      <Inline space="space.100">
        <Button appearance="primary" onClick={save} isDisabled={saving}>
          {saving ? 'Saving…' : 'Save promise'}
        </Button>
        <Button appearance="subtle" onClick={onCancel}>
          Cancel
        </Button>
      </Inline>
    </Stack>
  );
}

const anyOpenRisk = (list) => list.some((p) => ['AT_RISK', 'BROKEN'].includes(p.status));

function App() {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key;
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [showForm, setShowForm] = useState(false);

  const load = useCallback(async () => {
    if (!issueKey) return;
    try {
      setData(await call('getIssueView', { issueKey }));
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, [issueKey]);

  useEffect(() => {
    load();
  }, [load]);

  if (error) {
    return (
      <SectionMessage appearance="error" title="PromiseKeeper couldn't load">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (!data) return <Spinner label="Loading promises" />;

  const { carrying, madeHere, viaParent, parentKey } = data;
  const nothing = carrying.length === 0 && madeHere.length === 0 && viaParent.length === 0;

  return (
    <Stack space="space.200">
      {carrying.length > 0 ? (
        <Stack space="space.100">
          <SectionMessage
            appearance={anyOpenRisk(carrying) ? 'warning' : 'information'}
            title={`This work carries ${carrying.length} customer promise${carrying.length === 1 ? '' : 's'}`}
          >
            <Text>Moving it to a later sprint or release, or flagging it as blocked, can break them.</Text>
          </SectionMessage>
          {carrying.map((p) => (
            <PromiseCard key={p.id} promise={p} onChanged={load} showDelivering={false} />
          ))}
        </Stack>
      ) : null}

      {viaParent.length > 0 ? (
        <Stack space="space.100">
          <SectionMessage
            appearance={anyOpenRisk(viaParent) ? 'warning' : 'information'}
            title={`Part of ${parentKey}, which carries ${viaParent.length} customer promise${viaParent.length === 1 ? '' : 's'}`}
          >
            <Text>The promise lands when the last open story under {parentKey} lands, so this story's dates count.</Text>
          </SectionMessage>
          {viaParent.map((p) => (
            <PromiseCard key={p.id} promise={p} onChanged={load} />
          ))}
        </Stack>
      ) : null}

      {madeHere.length > 0 ? (
        <Stack space="space.100">
          <Text>
            <Strong>Promises made on this ticket</Strong>
          </Text>
          {madeHere.map((p) => (
            <PromiseCard key={p.id} promise={p} onChanged={load} />
          ))}
        </Stack>
      ) : null}

      {nothing && !showForm ? (
        <Text color="color.text.subtle">No customer promises are linked to this ticket.</Text>
      ) : null}

      {showForm ? (
        <PromiseForm
          issueKey={issueKey}
          accountId={context?.accountId}
          onCancel={() => setShowForm(false)}
          onSaved={async () => {
            setShowForm(false);
            await load();
          }}
        />
      ) : (
        <Inline space="space.100">
          <Button appearance={nothing ? 'primary' : 'default'} onClick={() => setShowForm(true)}>
            Log a promise
          </Button>
          <Button appearance="subtle" onClick={load}>
            Refresh
          </Button>
        </Inline>
      )}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
