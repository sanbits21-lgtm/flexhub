import { useEffect, useState } from 'react';
import Modal from './Modal';
import { membersAPI, memberPlansAPI } from '../services/api';
import { DietEditor, WorkoutEditor, blank, btn, btnPrimary, toForm, toPayload } from './PlanEditor';
import BodyTypeSelect from './BodyTypeSelect';

const when = (d) => new Date(d).toLocaleDateString();

// Staff-written plans for one member. A plan saved here appears in the member's app under
// "From your trainer", next to (not instead of) the plans they generate themselves.
export default function MemberPlansModal({ member, open, onClose }) {
  const [type, setType] = useState('workout');
  const [data, setData] = useState(null);
  const [editor, setEditor] = useState(null); // form state while writing, null while viewing
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [bodyType, setBodyType] = useState('');

  const load = () => memberPlansAPI.list(member._id).then((r) => setData(r.data)).catch((e) => setError(e.response?.data?.message || 'Could not load plans.'));
  useEffect(() => {
    if (!open || !member) return;
    setType('workout'); setEditor(null); setError(''); setData(null); setBodyType(member.bodyType || '');
    // The row it was opened from may be older than the latest change.
    membersAPI.getOne(member._id).then((r) => setBodyType(r.data.bodyType || '')).catch(() => {});
    load();
  }, [open, member?._id]);

  if (!member) return null;
  const current = data?.current?.[type];
  const switchType = (t) => { setType(t); setEditor(null); setError(''); };

  const startDraft = async () => {
    setBusy(true); setError('');
    try {
      const res = await memberPlansAPI.draft(member._id, { type });
      setEditor(toForm(type, res.data.content));
    } catch (e) { setError(e.response?.data?.message || 'Could not make a suggestion.'); } finally { setBusy(false); }
  };

  const save = async () => {
    setBusy(true); setError('');
    try {
      await memberPlansAPI.create(member._id, { type, content: toPayload(type, editor) });
      setEditor(null);
      await load();
    } catch (e) { setError(e.response?.data?.message || 'Could not save the plan.'); } finally { setBusy(false); }
  };

  const withdraw = async () => {
    if (!window.confirm('Remove this plan from the member\'s app?')) return;
    setBusy(true); setError('');
    try { await memberPlansAPI.withdraw(member._id, current._id); await load(); } catch (e) { setError(e.response?.data?.message || 'Could not remove the plan.'); } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} wide title={`Workout & diet plans: ${member.name}`}>
      <div className="flex gap-2 mb-4">
        {['workout', 'diet'].map((t) => (
          <button key={t} type="button" onClick={() => switchType(t)} className={`px-3 py-1.5 rounded text-sm ${type === t ? 'bg-accent-strong text-white dark:bg-accent dark:text-accent-ink dark:font-semibold' : 'border dark:border-gray-600 dark:text-gray-100'}`}>
            {t === 'workout' ? 'Workout' : 'Diet'}
          </button>
        ))}
      </div>

      <div className="mb-4 flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
        <span>Body type</span>
        <BodyTypeSelect memberId={member._id} value={bodyType} onChange={setBodyType} onError={setError} />
        <span className="text-xs text-gray-500 dark:text-gray-400">Only staff see this.</span>
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400 mb-3">{error}</p>}

      {editor ? (
        <>
          {type === 'workout' ? <WorkoutEditor value={editor} onChange={setEditor} /> : <DietEditor value={editor} onChange={setEditor} />}
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-3">The member sees this in their app straight away, with a standard &ldquo;not medical advice&rdquo; note added.</p>
          <div className="flex gap-2 mt-3">
            <button type="button" className={btnPrimary} onClick={save} disabled={busy || !editor.title.trim()}>{busy ? 'Saving...' : 'Save and send to member'}</button>
            <button type="button" className={btn} onClick={() => setEditor(null)} disabled={busy}>Cancel</button>
          </div>
        </>
      ) : (
        <div className="space-y-3 text-sm text-gray-700 dark:text-gray-200">
          {!data && !error && <p className="text-gray-500">Loading...</p>}
          {data && (current ? (
            <div className="border rounded p-3 dark:border-gray-700">
              <div className="font-medium">{current.content.title}</div>
              <div className="text-xs text-gray-500 dark:text-gray-400">By {current.createdByName || 'staff'} on {when(current.createdAt)}</div>
              <div className="mt-1">
                {type === 'workout'
                  ? `${current.content.days.length} day${current.content.days.length === 1 ? '' : 's'}: ${current.content.days.map((d) => d.focus).join(', ')}`
                  : `${current.content.caloriesTarget} kcal, ${current.content.proteinG} g protein, ${current.content.meals.length} meals`}
              </div>
            </div>
          ) : <p className="text-gray-500 dark:text-gray-400">No {type} plan from staff yet. The member can still make their own in the app.</p>)}
          {data && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btnPrimary} onClick={() => setEditor(blank[type]())} disabled={busy}>Write a new plan</button>
              <button type="button" className={btn} onClick={startDraft} disabled={busy}>{busy ? 'Working...' : 'Start from a suggestion'}</button>
              {current && <button type="button" className={btn} onClick={() => setEditor(toForm(type, current.content))} disabled={busy}>Edit current</button>}
              {current && <button type="button" className={`${btn} text-red-600 dark:text-red-400`} onClick={withdraw} disabled={busy}>Remove from app</button>}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
