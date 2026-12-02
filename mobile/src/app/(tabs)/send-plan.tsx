import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Banner, Button, Card, Choice, EmptyState, ErrorText, Muted, Screen, Select } from '../../components/ui';
import { DietFields, WorkoutFields } from '../../components/PlanForm';
import { api, type BodyType, type PlanAudience } from '../../lib/api';
import { blankDiet, blankWorkout, dietPayload, workoutPayload, type DietForm, type PlanType, type WorkoutForm } from '../../lib/planForm';
import { colors } from '../../lib/theme';

const BODY = [{ value: 'lean', label: 'Lean' }, { value: 'athletic', label: 'Athletic' }, { value: 'heavy', label: 'Heavier build' }] as const;
const FILTERS = [
  { key: 'bodyType', label: 'Body type', options: [...BODY, { value: 'unset', label: 'Not set' }] },
  { key: 'goal', label: 'Goal', options: [{ value: 'lose_fat', label: 'Lose fat' }, { value: 'build_muscle', label: 'Build muscle' }, { value: 'stay_fit', label: 'Stay fit' }, { value: 'improve_endurance', label: 'Endurance' }] },
  { key: 'level', label: 'Level', options: [{ value: 'beginner', label: 'Beginner' }, { value: 'intermediate', label: 'Intermediate' }, { value: 'advanced', label: 'Advanced' }] },
  { key: 'diet', label: 'Food', options: [{ value: 'veg', label: 'Vegetarian' }, { value: 'eggetarian', label: 'Eggetarian' }, { value: 'non_veg', label: 'Non-vegetarian' }, { value: 'vegan', label: 'Vegan' }] },
] as const;

// One plan to several members: write it, narrow the list, tick who gets it. Trainers reach the members assigned to them.
export default function SendPlan() {
  const [step, setStep] = useState<'write' | 'choose'>('write');
  const [type, setType] = useState<PlanType>('workout');
  const [workout, setWorkout] = useState<WorkoutForm>(blankWorkout);
  const [diet, setDiet] = useState<DietForm>(blankDiet);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [audience, setAudience] = useState<PlanAudience | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState('');
  const title = (type === 'workout' ? workout.title : diet.title).trim();

  useEffect(() => {
    if (step !== 'choose') return undefined;
    let current = true;
    setAudience(null);
    const query = Object.entries(filters).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    api.get<PlanAudience>(`/members/plan-audience${query ? `?${query}` : ''}`)
      .then((r) => {
        if (!current) return;
        setAudience(r);
        // Ticks stay only on people still in view.
        setChosen((c) => c.filter((id) => r.members.some((m) => m._id === id)));
      })
      .catch((e) => current && setProblem(e instanceof Error ? e.message : 'Could not load members.'));
    return () => { current = false; };
  }, [step, filters]);

  const max = audience?.maxRecipients ?? 200;
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : c.length < max ? [...c, id] : c));
  const setBodyType = async (id: string, bodyType: BodyType | '') => {
    try {
      await api.put(`/members/${id}/body-type`, { bodyType: bodyType || null });
      setAudience((a) => (a ? { ...a, members: a.members.map((m) => (m._id === id ? { ...m, bodyType: bodyType || undefined } : m)) } : a));
    } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save the body type.'); }
  };
  const send = async () => {
    setBusy(true); setProblem(null);
    try {
      const content = type === 'workout' ? workoutPayload(workout) : dietPayload(diet);
      const res = await api.post<{ sent: number }>('/members/plans/bulk', { type, content, memberIds: chosen });
      setDone(`"${title}" sent to ${res.sent} member${res.sent === 1 ? '' : 's'}.`);
      setStep('write'); setWorkout(blankWorkout()); setDiet(blankDiet()); setChosen([]); setFilters({});
    } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not send the plan.'); } finally { setBusy(false); }
  };

  return (
    <Screen title="Send a plan" subtitle={step === 'write' ? 'Write it' : 'Choose members'}
      right={<Button title="Close" kind="ghost" small onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />}>
      {done ? <Banner tone="success">{done}</Banner> : null}
      <ErrorText>{problem}</ErrorText>
      {step === 'write' ? (
        <>
          <Choice value={type} options={[{ value: 'workout', label: 'Workout' }, { value: 'diet', label: 'Diet' }]} onChange={setType} />
          {type === 'workout' ? <WorkoutFields value={workout} onChange={setWorkout} /> : <DietFields value={diet} onChange={setDiet} />}
          <Button title="Choose members" disabled={!title} onPress={() => { setDone(''); setProblem(null); setStep('choose'); }} />
        </>
      ) : (
        <>
          <Card>
            {FILTERS.map((f) => (
              <Select key={f.key} label={f.label} value={filters[f.key] ?? ''} options={[...f.options]} clearLabel="Any" placeholder="Any" onChange={(v) => setFilters((s) => ({ ...s, [f.key]: v }))} />
            ))}
          </Card>
          {!audience ? <Muted>Loading...</Muted> : audience.members.length === 0 ? <Card><EmptyState icon="people-outline" title="No members match" /></Card> : (
            <>
              <Button title={chosen.length >= Math.min(max, audience.members.length) ? 'Untick everyone' : `Tick all ${Math.min(max, audience.members.length)} shown`} kind="secondary" small
                onPress={() => setChosen(chosen.length >= Math.min(max, audience.members.length) ? [] : audience.members.slice(0, max).map((m) => m._id))} />
              {audience.members.map((m) => {
                const on = chosen.includes(m._id);
                return (
                  <Card key={m._id} style={{ gap: 6 }}>
                    <Pressable onPress={() => toggle(m._id)} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`Send to ${m.name}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}>
                      <Ionicons name={on ? 'checkbox' : 'square-outline'} size={24} color={on ? colors.link : colors.muted} />
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: colors.ink, fontWeight: '700', fontSize: 15 }}>{m.name}</Text>
                        <Muted>{m.memberCode}</Muted>
                      </View>
                    </Pressable>
                    <Select label={`Body type of ${m.name}`} value={m.bodyType ?? ''} options={[...BODY]} clearLabel="Not set" placeholder="Not set" onChange={(v) => { void setBodyType(m._id, v as BodyType | ''); }} />
                  </Card>
                );
              })}
            </>
          )}
          <Button title={`Send to ${chosen.length} member${chosen.length === 1 ? '' : 's'}`} disabled={!chosen.length} busy={busy} onPress={send} />
          <Button title="Back to the plan" kind="ghost" onPress={() => setStep('write')} />
        </>
      )}
    </Screen>
  );
}
