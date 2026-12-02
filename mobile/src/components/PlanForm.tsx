import { Text, View } from 'react-native';
import { Button, Card, Field } from './ui';
import { blankExercise, type DietForm, type WorkoutForm } from '../lib/planForm';
import { colors } from '../lib/theme';

const Heading = ({ children }: { children: string }) => <Text style={{ color: colors.ink, fontWeight: '800', fontSize: 16, marginBottom: 8 }}>{children}</Text>;
const Half = ({ children }: { children: React.ReactNode }) => <View style={{ flex: 1 }}>{children}</View>;

export function WorkoutFields({ value, onChange }: { value: WorkoutForm; onChange: (v: WorkoutForm) => void }) {
  const set = (patch: Partial<WorkoutForm>) => onChange({ ...value, ...patch });
  const setDay = (i: number, patch: Partial<WorkoutForm['days'][number]>) => set({ days: value.days.map((d, j) => (j === i ? { ...d, ...patch } : d)) });
  const setExercise = (i: number, k: number, patch: Partial<WorkoutForm['days'][number]['exercises'][number]>) =>
    setDay(i, { exercises: value.days[i]!.exercises.map((e, j) => (j === k ? { ...e, ...patch } : e)) });
  return (
    <>
      <Field label="Plan title" value={value.title} onChangeText={(title) => set({ title })} placeholder="e.g. Strength block 1" />
      <Field label="Short note (optional)" value={value.summary} onChangeText={(summary) => set({ summary })} />
      {value.days.map((d, i) => (
        <Card key={i} style={{ marginBottom: 12 }}>
          <Heading>{`Day ${i + 1}`}</Heading>
          <Field label="Focus" value={d.focus} onChangeText={(focus) => setDay(i, { focus })} placeholder="Upper body" />
          {d.exercises.map((e, k) => (
            <View key={k} style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 10 }}>
              <Field label={`Exercise ${k + 1}`} value={e.name} onChangeText={(name) => setExercise(i, k, { name })} placeholder="Incline press" />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Half><Field label="Sets" value={e.sets} onChangeText={(sets) => setExercise(i, k, { sets })} keyboardType="number-pad" /></Half>
                <Half><Field label="Reps" value={e.reps} onChangeText={(reps) => setExercise(i, k, { reps })} /></Half>
                <Half><Field label="Rest (s)" value={e.restSec} onChangeText={(restSec) => setExercise(i, k, { restSec })} keyboardType="number-pad" /></Half>
              </View>
              <Field label="Equipment" value={e.equipment} onChangeText={(equipment) => setExercise(i, k, { equipment })} />
              <Field label="Notes" value={e.notes} onChangeText={(notes) => setExercise(i, k, { notes })} />
              <Field label="YouTube video link (optional)" value={e.videoUrl} onChangeText={(videoUrl) => setExercise(i, k, { videoUrl })} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
              {d.exercises.length > 1 && <Button title="Remove exercise" kind="ghost" small onPress={() => setDay(i, { exercises: d.exercises.filter((_, j) => j !== k) })} />}
            </View>
          ))}
          <Button title="Add exercise" kind="secondary" small icon="add" onPress={() => setDay(i, { exercises: [...d.exercises, blankExercise()] })} />
          {value.days.length > 1 && <Button title="Remove this day" kind="ghost" small onPress={() => set({ days: value.days.filter((_, j) => j !== i) })} />}
        </Card>
      ))}
      {value.days.length < 7 && <Button title="Add day" kind="secondary" small icon="add" onPress={() => set({ days: [...value.days, { day: `Day ${value.days.length + 1}`, focus: '', exercises: [blankExercise()] }] })} />}
      <View style={{ height: 12 }} />
      <Field label="Notes (one per line, optional)" value={value.notes} onChangeText={(notes) => set({ notes })} multiline />
    </>
  );
}

export function DietFields({ value, onChange }: { value: DietForm; onChange: (v: DietForm) => void }) {
  const set = (patch: Partial<DietForm>) => onChange({ ...value, ...patch });
  const setMeal = (i: number, patch: Partial<DietForm['meals'][number]>) => set({ meals: value.meals.map((m, j) => (j === i ? { ...m, ...patch } : m)) });
  return (
    <>
      <Field label="Plan title" value={value.title} onChangeText={(title) => set({ title })} placeholder="e.g. High protein veg plan" />
      <Field label="Short note (optional)" value={value.summary} onChangeText={(summary) => set({ summary })} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Half><Field label="Calories a day" value={value.caloriesTarget} onChangeText={(caloriesTarget) => set({ caloriesTarget })} keyboardType="number-pad" /></Half>
        <Half><Field label="Protein (g)" value={value.proteinG} onChangeText={(proteinG) => set({ proteinG })} keyboardType="number-pad" /></Half>
      </View>
      {value.meals.map((m, i) => (
        <Card key={i} style={{ marginBottom: 12 }}>
          <Field label="Meal" value={m.name} onChangeText={(name) => setMeal(i, { name })} placeholder="Breakfast" />
          <Field label="Foods (one per line)" value={m.items} onChangeText={(items) => setMeal(i, { items })} multiline />
          <Field label="Calories" value={m.calories} onChangeText={(calories) => setMeal(i, { calories })} keyboardType="number-pad" />
          {value.meals.length > 1 && <Button title="Remove meal" kind="ghost" small onPress={() => set({ meals: value.meals.filter((_, j) => j !== i) })} />}
        </Card>
      ))}
      {value.meals.length < 8 && <Button title="Add meal" kind="secondary" small icon="add" onPress={() => set({ meals: [...value.meals, { name: '', items: '', calories: '' }] })} />}
      <View style={{ height: 12 }} />
      <Field label="Tips (one per line, optional)" value={value.tips} onChangeText={(tips) => set({ tips })} multiline />
    </>
  );
}
