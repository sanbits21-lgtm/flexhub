// Writing a workout or diet plan: the form used by staff (for a member, or for many) and by members for their own.
export const input = 'border rounded px-2 py-1 w-full text-sm dark:bg-gray-900 dark:border-gray-600 dark:text-gray-100';
const label = 'block text-xs text-gray-500 dark:text-gray-400 mb-1';
export const btn = 'border rounded px-3 py-1.5 text-sm dark:border-gray-600 dark:text-gray-100';
export const btnPrimary = 'bg-accent-strong text-white rounded px-4 py-1.5 text-sm dark:bg-accent dark:text-accent-ink dark:font-semibold disabled:opacity-50';

const lines = (text) => text.split('\n').map((s) => s.trim()).filter(Boolean);
const num = (v, fallback = 0) => (v === '' || v === null || Number.isNaN(Number(v)) ? fallback : Number(v));

const blankExercise = () => ({ name: '', sets: '3', reps: '10', restSec: '60', equipment: '', notes: '', videoUrl: '' });
export const blank = {
  workout: () => ({ title: '', summary: '', days: [{ day: 'Day 1', focus: '', exercises: [blankExercise()] }], notes: '' }),
  diet: () => ({ title: '', summary: '', caloriesTarget: '2000', proteinG: '100', meals: [{ name: 'Breakfast', items: '', calories: '' }], tips: '' }),
};

// Saved plan -> form state (numbers become strings, lists become one-per-line text).
export const toForm = (type, c) => (type === 'workout'
  ? {
    title: c.title, summary: c.summary || '', notes: (c.notes || []).join('\n'),
    days: c.days.map((d) => ({
      day: d.day, focus: d.focus,
      exercises: d.exercises.map((e) => ({ name: e.name, sets: String(e.sets), reps: e.reps, restSec: String(e.restSec ?? ''), equipment: e.equipment || '', notes: e.notes || '', videoUrl: e.videoUrl || '' })),
    })),
  }
  : {
    title: c.title, summary: c.summary || '', caloriesTarget: String(c.caloriesTarget), proteinG: String(c.proteinG), tips: (c.tips || []).join('\n'),
    meals: c.meals.map((m) => ({ name: m.name, items: m.items.join('\n'), calories: String(m.calories) })),
  });

// Form state -> what the API validates. Blank rows are dropped rather than rejected.
export const toPayload = (type, f) => {
  if (type === 'diet') {
    return {
      title: f.title.trim(), summary: f.summary.trim(), tips: lines(f.tips),
      caloriesTarget: num(f.caloriesTarget), proteinG: num(f.proteinG),
      meals: f.meals.filter((m) => m.name.trim() && lines(m.items).length).map((m) => ({ name: m.name.trim(), items: lines(m.items), calories: num(m.calories) })),
    };
  }
  const days = f.days.map((d) => ({
    day: d.day.trim() || 'Day', focus: d.focus.trim() || 'Workout',
    exercises: d.exercises.filter((e) => e.name.trim()).map((e) => ({
      name: e.name.trim(), sets: num(e.sets, 1), reps: e.reps.trim() || '10', restSec: num(e.restSec, 0), equipment: e.equipment.trim() || 'Bodyweight', notes: e.notes.trim(), videoUrl: (e.videoUrl || '').trim(),
    })),
  })).filter((d) => d.exercises.length);
  return { title: f.title.trim(), summary: f.summary.trim(), notes: lines(f.notes), days, daysPerWeek: days.length };
};

function Field({ title, children }) {
  return <div><label className={label}>{title}</label>{children}</div>;
}

export function WorkoutEditor({ value, onChange }) {
  const set = (patch) => onChange({ ...value, ...patch });
  const setDay = (i, patch) => set({ days: value.days.map((d, j) => (j === i ? { ...d, ...patch } : d)) });
  const setEx = (i, k, patch) => setDay(i, { exercises: value.days[i].exercises.map((e, j) => (j === k ? { ...e, ...patch } : e)) });
  return (
    <div className="space-y-3">
      <Field title="Plan title"><input className={input} value={value.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Rohan: strength block 1" /></Field>
      <Field title="Short note for the member (optional)"><input className={input} value={value.summary} onChange={(e) => set({ summary: e.target.value })} /></Field>

      {value.days.map((d, i) => (
        <div key={i} className="border rounded p-3 space-y-2 dark:border-gray-700">
          <div className="flex gap-2 items-end">
            <div className="w-28"><Field title="Day"><input className={input} value={d.day} onChange={(e) => setDay(i, { day: e.target.value })} /></Field></div>
            <div className="flex-1"><Field title="Focus"><input className={input} value={d.focus} onChange={(e) => setDay(i, { focus: e.target.value })} placeholder="Upper body" /></Field></div>
            {value.days.length > 1 && <button type="button" className="text-red-600 dark:text-red-400 text-sm pb-1" onClick={() => set({ days: value.days.filter((_, j) => j !== i) })}>Remove day</button>}
          </div>
          {d.exercises.map((e, k) => (
            <div key={k} className="grid grid-cols-12 gap-2 items-end">
              <div className="col-span-12 sm:col-span-4"><Field title={k === 0 ? 'Exercise' : ''}><input className={input} value={e.name} onChange={(ev) => setEx(i, k, { name: ev.target.value })} placeholder="Incline press" /></Field></div>
              <div className="col-span-3 sm:col-span-1"><Field title={k === 0 ? 'Sets' : ''}><input className={input} inputMode="numeric" value={e.sets} onChange={(ev) => setEx(i, k, { sets: ev.target.value })} /></Field></div>
              <div className="col-span-3 sm:col-span-2"><Field title={k === 0 ? 'Reps' : ''}><input className={input} value={e.reps} onChange={(ev) => setEx(i, k, { reps: ev.target.value })} placeholder="8-10" /></Field></div>
              <div className="col-span-3 sm:col-span-1"><Field title={k === 0 ? 'Rest s' : ''}><input className={input} inputMode="numeric" value={e.restSec} onChange={(ev) => setEx(i, k, { restSec: ev.target.value })} /></Field></div>
              <div className="col-span-3 sm:col-span-2"><Field title={k === 0 ? 'Equipment' : ''}><input className={input} value={e.equipment} onChange={(ev) => setEx(i, k, { equipment: ev.target.value })} /></Field></div>
              <div className="col-span-10 sm:col-span-1"><Field title={k === 0 ? 'Notes' : ''}><input className={input} value={e.notes} onChange={(ev) => setEx(i, k, { notes: ev.target.value })} /></Field></div>
              <button type="button" aria-label="Remove exercise" className="col-span-2 sm:col-span-1 text-red-600 dark:text-red-400 text-sm pb-1" onClick={() => setDay(i, { exercises: d.exercises.filter((_, j) => j !== k) })}>Remove</button>
              <div className="col-span-12"><input className={input} type="url" aria-label={`YouTube video for ${e.name || 'this exercise'}`} value={e.videoUrl || ''} onChange={(ev) => setEx(i, k, { videoUrl: ev.target.value })} placeholder="YouTube video link (optional)" /></div>
            </div>
          ))}
          <button type="button" className="text-blue-600 dark:text-blue-400 text-sm hover:underline" onClick={() => setDay(i, { exercises: [...d.exercises, blankExercise()] })}>+ Add exercise</button>
        </div>
      ))}
      {value.days.length < 7 && (
        <button type="button" className={btn} onClick={() => set({ days: [...value.days, { day: `Day ${value.days.length + 1}`, focus: '', exercises: [blankExercise()] }] })}>+ Add day</button>
      )}
      <Field title="Notes for the member (one per line, optional)"><textarea className={input} rows={3} value={value.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Skip jumping moves for 4 weeks." /></Field>
    </div>
  );
}

export function DietEditor({ value, onChange }) {
  const set = (patch) => onChange({ ...value, ...patch });
  const setMeal = (i, patch) => set({ meals: value.meals.map((m, j) => (j === i ? { ...m, ...patch } : m)) });
  return (
    <div className="space-y-3">
      <Field title="Plan title"><input className={input} value={value.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. High protein veg plan" /></Field>
      <Field title="Short note for the member (optional)"><input className={input} value={value.summary} onChange={(e) => set({ summary: e.target.value })} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field title="Calories per day"><input className={input} inputMode="numeric" value={value.caloriesTarget} onChange={(e) => set({ caloriesTarget: e.target.value })} /></Field>
        <Field title="Protein per day (g)"><input className={input} inputMode="numeric" value={value.proteinG} onChange={(e) => set({ proteinG: e.target.value })} /></Field>
      </div>
      {value.meals.map((m, i) => (
        <div key={i} className="border rounded p-3 space-y-2 dark:border-gray-700">
          <div className="flex gap-2 items-end">
            <div className="flex-1"><Field title="Meal"><input className={input} value={m.name} onChange={(e) => setMeal(i, { name: e.target.value })} placeholder="Breakfast" /></Field></div>
            <div className="w-28"><Field title="Calories"><input className={input} inputMode="numeric" value={m.calories} onChange={(e) => setMeal(i, { calories: e.target.value })} /></Field></div>
            {value.meals.length > 1 && <button type="button" className="text-red-600 dark:text-red-400 text-sm pb-1" onClick={() => set({ meals: value.meals.filter((_, j) => j !== i) })}>Remove</button>}
          </div>
          <Field title="Foods (one per line)"><textarea className={input} rows={3} value={m.items} onChange={(e) => setMeal(i, { items: e.target.value })} placeholder={'2 eggs\n1 cup oats'} /></Field>
        </div>
      ))}
      {value.meals.length < 8 && <button type="button" className={btn} onClick={() => set({ meals: [...value.meals, { name: '', items: '', calories: '' }] })}>+ Add meal</button>}
      <Field title="Tips for the member (one per line, optional)"><textarea className={input} rows={3} value={value.tips} onChange={(e) => set({ tips: e.target.value })} /></Field>
    </div>
  );
}
