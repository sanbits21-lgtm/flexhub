import { useState } from 'react';
import { Card, Muted, Pill, Stat } from './ui';
import { videoId } from '../utils/youtube';

// "Watch" opens the player in place. Nothing is loaded from YouTube until the member asks, so opening a plan tells YouTube nothing.
function ExerciseVideo({ url, name }) {
  const [open, setOpen] = useState(false);
  const id = videoId(url);
  if (!id) return null;
  return (
    <div className="mt-2">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="text-sm font-semibold text-accent-strong hover:underline dark:text-accent">
        {open ? 'Hide video' : '▶ Watch how to do it'}
      </button>
      {open && (
        <div className="mt-2">
          <div className="aspect-video overflow-hidden rounded-xl bg-black">
            <iframe
              className="h-full w-full"
              src={`https://www.youtube-nocookie.com/embed/${id}?rel=0`}
              title={`Video: ${name}`}
              allow="accelerometer; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              // The player refuses to run without knowing which site embeds it.
              referrerPolicy="strict-origin-when-cross-origin"
            />
          </div>
          <a href={url} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs text-gray-500 underline dark:text-gray-400">Open in YouTube</a>
        </div>
      )}
    </div>
  );
}

export function WorkoutBody({ plan }) {
  return (
    <>
      {plan.days.map((d) => (
        <Card key={d.day} className="space-y-1">
          <div className="flex items-center justify-between mb-1">
            <h3 className="text-lg font-extrabold text-gray-900 dark:text-gray-100">{d.focus}</h3>
            <Pill tone="accent">{d.day}</Pill>
          </div>
          {d.exercises.map((e, i) => (
            <div key={`${e.name}-${i}`} className="py-2.5 border-t border-gray-100 dark:border-gray-700">
              <div className="flex items-center gap-3">
                <div className="min-w-16 text-center rounded-xl bg-gray-100 dark:bg-gray-700 py-1.5 font-extrabold text-gray-900 dark:text-gray-100">{e.sets} x {e.reps}</div>
                <div className="min-w-0">
                  <p className="font-semibold text-gray-900 dark:text-gray-100">{e.name}</p>
                  <Muted>{[e.equipment, e.restSec ? `rest ${e.restSec}s` : '', e.notes].filter(Boolean).join(' | ')}</Muted>
                </div>
              </div>
              <ExerciseVideo url={e.videoUrl} name={e.name} />
            </div>
          ))}
        </Card>
      ))}
      {plan.notes?.length > 0 && (
        <Card>
          <p className="font-bold text-gray-900 dark:text-gray-100 mb-1">Good to know</p>
          {plan.notes.map((n) => <Muted key={n}>- {n}</Muted>)}
        </Card>
      )}
    </>
  );
}

export function DietBody({ plan }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Stat label="Calories / day" value={plan.caloriesTarget} tone="accent" />
        <Stat label="Protein / day" value={`${plan.proteinG} g`} />
      </div>
      {plan.meals.map((m) => (
        <Card key={m.name} className="space-y-1">
          <div className="flex items-baseline justify-between">
            <h3 className="text-lg font-extrabold text-gray-900 dark:text-gray-100">{m.name}</h3>
            <span className="font-bold text-blue-600 dark:text-accent">{m.calories} kcal</span>
          </div>
          {m.items.map((item) => <p key={item} className="text-gray-900 dark:text-gray-100">•  {item}</p>)}
        </Card>
      ))}
      {plan.tips?.length > 0 && (
        <Card>
          <p className="font-bold text-gray-900 dark:text-gray-100 mb-1">Tips</p>
          {plan.tips.map((t) => <Muted key={t}>- {t}</Muted>)}
        </Card>
      )}
    </>
  );
}
