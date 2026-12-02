// Writing a workout or diet plan: text boxes on one side, what the server accepts on the other. The same rules as the website
// (frontend/src/components/PlanEditor.jsx): blank rows are dropped rather than refused.
import type { DietPlan, WorkoutPlan } from './api';

export type ExerciseForm = { name: string; sets: string; reps: string; restSec: string; equipment: string; notes: string; videoUrl: string };
export type WorkoutForm = { title: string; summary: string; notes: string; days: { day: string; focus: string; exercises: ExerciseForm[] }[] };
export type DietForm = { title: string; summary: string; caloriesTarget: string; proteinG: string; tips: string; meals: { name: string; items: string; calories: string }[] };
export type PlanType = 'workout' | 'diet';

const lines = (text: string) => text.split('\n').map((s) => s.trim()).filter(Boolean);
const num = (v: string, fallback = 0) => (v.trim() === '' || Number.isNaN(Number(v)) ? fallback : Number(v));

export const blankExercise = (): ExerciseForm => ({ name: '', sets: '3', reps: '10', restSec: '60', equipment: '', notes: '', videoUrl: '' });
export const blankWorkout = (): WorkoutForm => ({ title: '', summary: '', notes: '', days: [{ day: 'Day 1', focus: '', exercises: [blankExercise()] }] });
export const blankDiet = (): DietForm => ({ title: '', summary: '', caloriesTarget: '2000', proteinG: '100', tips: '', meals: [{ name: 'Breakfast', items: '', calories: '' }] });

export const workoutToForm = (c: WorkoutPlan): WorkoutForm => ({
  title: c.title, summary: c.summary || '', notes: (c.notes || []).join('\n'),
  days: c.days.map((d) => ({
    day: d.day, focus: d.focus,
    exercises: d.exercises.map((e) => ({ name: e.name, sets: String(e.sets), reps: e.reps, restSec: String(e.restSec ?? ''), equipment: e.equipment || '', notes: e.notes || '', videoUrl: e.videoUrl || '' })),
  })),
});
export const dietToForm = (c: DietPlan): DietForm => ({
  title: c.title, summary: c.summary || '', caloriesTarget: String(c.caloriesTarget), proteinG: String(c.proteinG), tips: (c.tips || []).join('\n'),
  meals: c.meals.map((m) => ({ name: m.name, items: m.items.join('\n'), calories: String(m.calories) })),
});

export const workoutPayload = (f: WorkoutForm) => {
  const days = f.days.map((d) => ({
    day: d.day.trim() || 'Day', focus: d.focus.trim() || 'Workout',
    exercises: d.exercises.filter((e) => e.name.trim()).map((e) => ({
      name: e.name.trim(), sets: num(e.sets, 1), reps: e.reps.trim() || '10', restSec: num(e.restSec, 0), equipment: e.equipment.trim() || 'Bodyweight', notes: e.notes.trim(), videoUrl: e.videoUrl.trim(),
    })),
  })).filter((d) => d.exercises.length);
  return { title: f.title.trim(), summary: f.summary.trim(), notes: lines(f.notes), days, daysPerWeek: days.length };
};
export const dietPayload = (f: DietForm) => ({
  title: f.title.trim(), summary: f.summary.trim(), tips: lines(f.tips), caloriesTarget: num(f.caloriesTarget), proteinG: num(f.proteinG),
  meals: f.meals.filter((m) => m.name.trim() && lines(m.items).length).map((m) => ({ name: m.name.trim(), items: lines(m.items), calories: num(m.calories) })),
});
