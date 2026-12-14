import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { Banner, Button, Card, Choice, EmptyState, ErrorText, Fab, Field, Loading, Pill, Row, Screen, Select, Sheet, Toggle } from '../../components/ui';
import { api, type PlanRow } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useBranch } from '../../lib/branch';
import { confirmAction } from '../../lib/dialog';
import { planLength, rupees } from '../../lib/format';
import { useLoad } from '../../lib/hooks';

// Shown until the server's list (GET /membership-plans/durations) arrives.
const FALLBACK_STANDARD = [{ value: 'monthly', label: 'Monthly' }, { value: 'quarterly', label: 'Quarterly' }, { value: 'half_yearly', label: 'Half-yearly' }, { value: 'yearly', label: 'Yearly' }];
type DurationList = { standard: { value: string; label: string }[]; customPeriods: { value: string; label: string; max: number }[] };
const FALLBACK_PERIODS = [{ value: 'days', label: 'Days', max: 3650 }, { value: 'weeks', label: 'Weeks', max: 520 }, { value: 'months', label: 'Months', max: 120 }];
const blank = { name: '', durationUnit: 'monthly' as PlanRow['durationUnit'], durationCount: '', durationPeriod: 'days' as NonNullable<PlanRow['durationPeriod']>, price: '', description: '', branchId: '', branchTouched: false, multi: false, isActive: true };

// Everyone can see the catalogue (a manager needs it to renew members); only the gym owner edits it.
export default function Plans() {
  const { role } = useAuth();
  const admin = role === 'tenant-admin';
  const { branches, branchName } = useBranch();
  const { data, loading, error, reload } = useLoad(() => api.get<PlanRow[]>('/membership-plans'));
  const { data: lengths } = useLoad(() => api.get<DurationList>('/membership-plans/durations'));
  const DURATIONS = [...(lengths?.standard ?? FALLBACK_STANDARD), { value: 'custom', label: 'Custom' }] as { value: PlanRow['durationUnit']; label: string }[];
  const PERIODS = (lengths?.customPeriods ?? FALLBACK_PERIODS) as { value: NonNullable<PlanRow['durationPeriod']>; label: string; max: number }[];
  const maxFor = (period: string) => PERIODS.find((x) => x.value === period)?.max ?? 3650;
  const [edit, setEdit] = useState<{ id?: string } | null>(null);
  const [f, setF] = useState({ ...blank });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof typeof blank>(k: K, v: (typeof blank)[K]) => setF((s) => ({ ...s, [k]: v }));

  const openNew = () => { setF({ ...blank }); setErr(null); setEdit({}); };
  const openEdit = (p: PlanRow) => { if (!admin) return; setF({ name: p.name, durationUnit: p.durationUnit, durationCount: p.durationCount ? String(p.durationCount) : '', durationPeriod: p.durationPeriod ?? 'days', price: String(p.price), description: p.description ?? '', branchId: p.branchIds?.length === 1 ? p.branchIds[0] ?? '' : '', branchTouched: false, multi: (p.branchIds?.length ?? 0) > 1, isActive: p.isActive }); setErr(null); setEdit({ id: p._id }); };

  const save = async () => {
    setErr(null);
    if (!f.name.trim() || f.price === '') { setErr('A plan needs a name and a price.'); return; }
    const custom = f.durationUnit === 'custom';
    const n = Number(f.durationCount);
    if (custom && (!Number.isInteger(n) || n < 1)) { setErr('Enter the plan length as a whole number, 1 or more.'); return; }
    if (custom && n > maxFor(f.durationPeriod)) { setErr(`A plan can be at most ${maxFor(f.durationPeriod)} ${f.durationPeriod} long.`); return; }
    setSaving(true);
    try {
      const body = { name: f.name.trim(), durationUnit: f.durationUnit, ...(custom ? { durationCount: n, durationPeriod: f.durationPeriod } : {}), price: Number(f.price), description: f.description.trim(), ...(edit?.id && !f.branchTouched ? {} : { branchId: f.branchId || null }), ...(edit?.id ? { isActive: f.isActive } : {}) };
      if (edit?.id) await api.put(`/membership-plans/${edit.id}`, body); else await api.post('/membership-plans', body);
      setEdit(null);
      await reload();
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not save.'); } finally { setSaving(false); }
  };
  const remove = async () => {
    if (!edit?.id || !(await confirmAction(`Deactivate "${f.name}"?`, 'New members can no longer buy it. Existing members keep it.', 'Deactivate'))) return;
    setSaving(true);
    try { await api.delete(`/membership-plans/${edit.id}`); setEdit(null); await reload(); } catch (e) { setErr(e instanceof Error ? e.message : 'Could not deactivate.'); } finally { setSaving(false); }
  };

  if (loading && !data) return <Loading />;
  const list = data ?? [];
  return (
    <Screen fab={admin ? <Fab title="New plan" onPress={openNew} /> : undefined} onRefresh={reload}>
      <Stack.Screen options={{ title: 'Membership plans' }} />
      <ErrorText>{error}</ErrorText>
      {!admin && <Banner tone="info">Plans are set by the gym owner. You can use them when renewing or enrolling members.</Banner>}
      {list.length === 0 ? <Card><EmptyState icon="pricetags-outline" title="No plans yet" text={admin ? 'Create the plans members can buy.' : undefined} /></Card> : (
        <Card style={{ paddingVertical: 4 }}>
          {list.map((p, i) => (
            <Row key={p._id} icon="pricetag" title={p.name} subtitle={`${planLength(p)}${p.branchIds?.length ? ` | ${p.branchIds.map((id) => branchName(id) || 'a branch').join(', ')}` : ' | all branches'}${p.description ? ` | ${p.description}` : ''}`}
              right={<View style={{ alignItems: 'flex-end', gap: 4 }}><Pill label={rupees(p.price)} tone="accent" />{!p.isActive && <Pill label="Inactive" tone="neutral" />}</View>} onPress={admin ? () => openEdit(p) : undefined} last={i === list.length - 1} />
          ))}
        </Card>
      )}
      <View style={{ height: 70 }} />

      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit plan' : 'New plan'}>
        <Field label="Name" value={f.name} onChangeText={(v) => set('name', v)} placeholder="Gold monthly" />
        <Choice label="Duration" value={f.durationUnit} options={DURATIONS} onChange={(v) => set('durationUnit', v)} />
        {f.durationUnit === 'custom' && (
          <>
            <Field label="Plan length" value={f.durationCount} onChangeText={(v) => set('durationCount', v.replace(/[^0-9]/g, ''))} keyboardType="number-pad" placeholder="e.g. 45" />
            <Choice label="Length is in" value={f.durationPeriod} options={PERIODS} onChange={(v) => set('durationPeriod', v)} />
          </>
        )}
        <Field label="Price (Rs)" value={f.price} onChangeText={(v) => set('price', v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" />
        <Field label="Description (optional)" value={f.description} onChangeText={(v) => set('description', v)} />
        <Select label="Available at" value={f.branchId} placeholder={f.multi && !f.branchTouched ? 'Several branches (change on the website)' : 'All branches'} clearLabel="All branches" onChange={(v) => setF((s) => ({ ...s, branchId: v, branchTouched: true }))} options={branches.map((b) => ({ value: b._id, label: b.name }))} />
        {edit?.id && <Toggle label="Active" hint="Inactive plans cannot be sold" value={f.isActive} onChange={(v) => set('isActive', v)} />}
        <ErrorText>{err}</ErrorText>
        <View style={{ gap: 10, marginTop: 6 }}>
          <Button title="Save" onPress={save} busy={saving} />
          {edit?.id && <Button title="Deactivate plan" kind="danger" onPress={remove} disabled={saving} />}
        </View>
      </Sheet>
    </Screen>
  );
}
