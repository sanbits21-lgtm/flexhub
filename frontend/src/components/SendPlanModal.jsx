import { useEffect, useState } from 'react';
import Modal from './Modal';
import { memberPlansAPI } from '../services/api';
import { DietEditor, WorkoutEditor, blank, btn, btnPrimary, input, toPayload } from './PlanEditor';
import BodyTypeSelect from './BodyTypeSelect';
import { BODY_TYPES } from '../utils/bodyTypes';

const GOALS = [['lose_fat', 'Lose fat'], ['build_muscle', 'Build muscle'], ['stay_fit', 'Stay fit'], ['improve_endurance', 'Endurance']];
const LEVELS = [['beginner', 'Beginner'], ['intermediate', 'Intermediate'], ['advanced', 'Advanced']];
const DIETS = [['veg', 'Vegetarian'], ['eggetarian', 'Eggetarian'], ['non_veg', 'Non-vegetarian'], ['vegan', 'Vegan']];
const nameOf = (list, v) => list.find(([k]) => k === v)?.[1];

function Filter({ label, value, options, onChange }) {
  return (
    <label className="block text-xs text-gray-500 dark:text-gray-400">{label}
      <select aria-label={label} className={`${input} mt-1`} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Any</option>
        {options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
    </label>
  );
}

// Write one plan, narrow the list by body type, goal, level and food preference, tick who gets it. Each member receives their own
// copy under "From your trainer".
export default function SendPlanModal({ open, onClose }) {
  const [step, setStep] = useState('write');
  const [type, setType] = useState('workout');
  const [editor, setEditor] = useState(blank.workout());
  const [filters, setFilters] = useState({ bodyType: '', goal: '', level: '', diet: '' });
  const [members, setMembers] = useState(null);
  const [chosen, setChosen] = useState(new Set());
  const [max, setMax] = useState(200);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  useEffect(() => {
    if (!open) return;
    setStep('write'); setType('workout'); setEditor(blank.workout()); setFilters({ bodyType: '', goal: '', level: '', diet: '' });
    setChosen(new Set()); setError(''); setDone('');
  }, [open]);

  useEffect(() => {
    if (!open || step !== 'choose') return undefined;
    let current = true;
    setMembers(null);
    const params = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
    memberPlansAPI.audience(params)
      .then((r) => {
        if (!current) return;
        setMembers(r.data.members);
        setMax(r.data.maxRecipients);
        // Ticks stay only on people still in view: nobody gets a plan from a filter they are no longer part of.
        setChosen((c) => new Set(r.data.members.filter((m) => c.has(m._id)).map((m) => m._id)));
      })
      .catch((e) => current && setError(e.response?.data?.message || 'Could not load members.'));
    return () => { current = false; };
  }, [open, step, filters]);

  const pickType = (t) => { setType(t); setEditor(blank[t]()); };
  const toggle = (id) => setChosen((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allShown = !!members?.length && members.every((m) => chosen.has(m._id));
  const toggleAll = () => setChosen(allShown ? new Set() : new Set(members.slice(0, max).map((m) => m._id)));

  const send = async () => {
    setBusy(true); setError('');
    try {
      const res = await memberPlansAPI.sendToMany({ type, content: toPayload(type, editor), memberIds: [...chosen] });
      setDone(`Sent to ${res.data.sent} member${res.data.sent === 1 ? '' : 's'}.`);
    } catch (e) { setError(e.response?.data?.message || 'Could not send the plan.'); } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} wide title="Send a plan to several members">
      {error && <p role="alert" className="mb-3 text-sm text-red-600 dark:text-red-400">{error}</p>}
      {done ? (
        <div className="space-y-3">
          <p role="status" className="text-sm text-green-700 dark:text-green-400">{done}</p>
          <button type="button" className={btnPrimary} onClick={onClose}>Close</button>
        </div>
      ) : step === 'write' ? (
        <>
          <div className="mb-4 flex gap-2">
            {['workout', 'diet'].map((t) => (
              <button key={t} type="button" aria-pressed={type === t} onClick={() => pickType(t)} className={type === t ? btnPrimary : btn}>{t === 'workout' ? 'Workout' : 'Diet'}</button>
            ))}
          </div>
          {type === 'workout' ? <WorkoutEditor value={editor} onChange={setEditor} /> : <DietEditor value={editor} onChange={setEditor} />}
          <button type="button" className={`${btnPrimary} mt-3`} disabled={!editor.title.trim()} onClick={() => { setError(''); setStep('choose'); }}>Choose members</button>
        </>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Filter label="Body type" value={filters.bodyType} options={[...BODY_TYPES.map((b) => [b.value, b.label]), ['unset', 'Not set']]} onChange={(v) => setFilters((f) => ({ ...f, bodyType: v }))} />
            <Filter label="Goal" value={filters.goal} options={GOALS} onChange={(v) => setFilters((f) => ({ ...f, goal: v }))} />
            <Filter label="Level" value={filters.level} options={LEVELS} onChange={(v) => setFilters((f) => ({ ...f, level: v }))} />
            <Filter label="Food" value={filters.diet} options={DIETS} onChange={(v) => setFilters((f) => ({ ...f, diet: v }))} />
          </div>
          {!members ? <p className="text-sm text-gray-500">Loading...</p> : members.length === 0 ? <p className="text-sm text-gray-500 dark:text-gray-400">No members match these filters.</p> : (
            <>
              <label className="flex items-center gap-2 text-sm font-medium text-gray-900 dark:text-gray-100">
                <input type="checkbox" checked={allShown} onChange={toggleAll} /> Select all shown ({Math.min(members.length, max)})
              </label>
              <ul className="max-h-72 divide-y overflow-y-auto rounded border dark:divide-gray-700 dark:border-gray-700">
                {members.map((m) => (
                  <li key={m._id} className="flex items-center gap-3 px-3 py-2">
                    <input type="checkbox" aria-label={`Send to ${m.name}`} checked={chosen.has(m._id)} disabled={!chosen.has(m._id) && chosen.size >= max} onChange={() => toggle(m._id)} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-gray-900 dark:text-gray-100">{m.name}</p>
                      <p className="truncate text-xs text-gray-500 dark:text-gray-400">{[m.memberCode, nameOf(GOALS, m.fitnessGoal), nameOf(LEVELS, m.experienceLevel), nameOf(DIETS, m.dietPreference)].filter(Boolean).join(' · ')}</p>
                    </div>
                    <BodyTypeSelect label={`Body type of ${m.name}`} memberId={m._id} value={m.bodyType} onError={setError} onChange={(v) => setMembers((list) => list.map((x) => (x._id === m._id ? { ...x, bodyType: v } : x)))} />
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="text-xs text-gray-500 dark:text-gray-400">&ldquo;{editor.title}&rdquo; appears in each member&rsquo;s app straight away. You can send to up to {max} members at once.</p>
          <div className="flex gap-2">
            <button type="button" className={btnPrimary} disabled={busy || !chosen.size} onClick={send}>{busy ? 'Sending...' : `Send to ${chosen.size} member${chosen.size === 1 ? '' : 's'}`}</button>
            <button type="button" className={btn} disabled={busy} onClick={() => setStep('write')}>Back to the plan</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
