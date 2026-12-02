import { useEffect, useState } from 'react';
import { Card, ErrorText, Toggle } from './ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

// The owner's choice about what members see beside the busy times. Off unless switched on.
export function GenderSplitSetting() {
  const { role, can } = useAuth();
  const show = role === 'tenant-admin' && can('features:peakHours');
  const [on, setOn] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (show) api.get<{ showGenderSplit?: boolean }>('/tenant-settings').then((r) => setOn(!!r.showGenderSplit)).catch(() => {});
  }, [show]);

  if (!show || on === null) return null;
  const change = async (next: boolean) => {
    setOn(next); setError(null);
    try { await api.put('/tenant-settings/gender-split', { enabled: next }); } catch (e) { setOn(!next); setError(e instanceof Error ? e.message : 'Could not save.'); }
  };
  return (
    <Card>
      <Toggle label="Show members the share of men and women in the gym now" hint="Only a rough split, and only while at least 10 people are inside, including at least 3 women and 3 men." value={on} onChange={change} />
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}
