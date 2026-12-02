import { useState } from 'react';
import { memberApi, errorText } from './api';
import { useLoad } from './useLoad';
import { Btn, Card, ErrorText, Muted, Pill, Section, inputCls } from './ui';
import { DietBody, WorkoutBody } from './PlanBody';
import { DietEditor, WorkoutEditor, blank, toForm, toPayload } from '../components/PlanEditor';

// Plans the member writes, and passing them to other members of the gym with a code. Nobody sees a list of other members.
export default function MyPlans({ type }) {
  const noun = type === 'workout' ? 'workout' : 'diet';
  const { data, error, reload } = useLoad('my-plans', () => memberApi.get('/member-app/my-plans').then((r) => r.data));
  const [editing, setEditing] = useState(null); // { id: null for a new one, form }
  const [openId, setOpenId] = useState('');
  const [code, setCode] = useState('');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [note, setNote] = useState('');
  const Body = type === 'workout' ? WorkoutBody : DietBody;
  const Editor = type === 'workout' ? WorkoutEditor : DietEditor;
  const mine = (data?.plans || []).filter((p) => p.type === type);

  const act = async (name, work, done = '') => {
    setBusy(name); setProblem(''); setNote('');
    try { await work(); setNote(done); await reload(); return true; } catch (e) { setProblem(errorText(e, 'That did not work.')); return false; } finally { setBusy(''); }
  };
  const save = () => act('save', async () => {
    const content = toPayload(type, editing.form);
    if (editing.id) await memberApi.put(`/member-app/my-plans/${editing.id}`, { content });
    else await memberApi.post('/member-app/my-plans', { type, content });
    setEditing(null);
  }, 'Saved.');
  const share = (p) => act(`share-${p._id}`, () => memberApi.post(`/member-app/my-plans/${p._id}/share`, {}), p.share ? 'The code now shows this version.' : 'Give this code to another member of your gym.');
  const stop = (p) => act(`stop-${p._id}`, () => memberApi.delete(`/member-app/my-plans/${p._id}/share`), 'Sharing stopped.');
  const remove = (p) => { if (window.confirm(`Delete "${p.content.title}"?`)) act(`del-${p._id}`, () => memberApi.delete(`/member-app/my-plans/${p._id}`), 'Deleted.'); };
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); setNote('Code copied.'); } catch { setNote(`Your code is ${text}`); } };

  const look = async (e) => {
    e.preventDefault();
    setBusy('look'); setProblem(''); setNote(''); setPreview(null);
    try {
      const res = await memberApi.post('/member-app/shared-plans/preview', { code });
      setPreview(res.data);
    } catch (err) { setProblem(errorText(err, 'No plan found for that code.')); } finally { setBusy(''); }
  };
  const keep = () => act('keep', async () => { await memberApi.post('/member-app/shared-plans/save', { code }); setPreview(null); setCode(''); }, 'Saved to your plans.');

  if (editing) {
    return (
      <Card className="space-y-3">
        <p className="font-bold text-gray-900 dark:text-gray-100">{editing.id ? `Change your ${noun} plan` : `Write a ${noun} plan`}</p>
        <Editor value={editing.form} onChange={(form) => setEditing((s) => ({ ...s, form }))} />
        <ErrorText>{problem}</ErrorText>
        <div className="flex gap-2">
          <Btn busy={busy === 'save'} disabled={!editing.form.title.trim()} onClick={save}>Save</Btn>
          <Btn kind="secondary" onClick={() => { setEditing(null); setProblem(''); }}>Cancel</Btn>
        </div>
      </Card>
    );
  }

  return (
    <>
      <Section title={`Your own ${noun} plans`} />
      <ErrorText>{problem || error}</ErrorText>
      {note && <p role="status" className="text-sm text-green-700 dark:text-green-400">{note}</p>}
      {mine.map((p) => {
        const open = openId === p._id;
        // "From your trainer" and generated plans appear above; a saved one says who it came from.
        return (
          <div key={p._id} className="space-y-2">
            <Card className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="mr-auto text-lg font-extrabold text-gray-900 dark:text-gray-100">{p.content.title}</h3>
                {p.source === 'shared' && <Pill tone="info">From {p.sharedByName || 'a member'}</Pill>}
              </div>
              {p.share && (
                <div className="rounded-xl bg-gray-100 p-3 dark:bg-gray-700">
                  <Muted>Share code</Muted>
                  <p className="font-mono text-2xl font-extrabold tracking-widest text-gray-900 dark:text-gray-100">{p.share.code}</p>
                  <div className="mt-1 flex gap-3 text-sm font-semibold">
                    <button type="button" className="text-accent-strong dark:text-accent" onClick={() => copy(p.share.code)}>Copy</button>
                    <button type="button" className="text-red-600 dark:text-red-400" onClick={() => stop(p)}>Stop sharing</button>
                  </div>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Btn small kind="secondary" aria-expanded={open} onClick={() => setOpenId(open ? '' : p._id)}>{open ? 'Hide' : 'View'}</Btn>
                <Btn small kind="secondary" onClick={() => { setProblem(''); setNote(''); setEditing({ id: p._id, form: toForm(type, p.content) }); }}>Edit</Btn>
                <Btn small kind="secondary" busy={busy === `share-${p._id}`} onClick={() => share(p)}>{p.share ? 'Update shared copy' : 'Share'}</Btn>
                <Btn small kind="secondary" busy={busy === `del-${p._id}`} onClick={() => remove(p)}>Delete</Btn>
              </div>
            </Card>
            {open && <><Body plan={p.content} /><Muted>{p.content.disclaimer}</Muted></>}
          </div>
        );
      })}
      <Card className="space-y-3">
        <Btn className="w-full" onClick={() => { setProblem(''); setNote(''); setEditing({ id: null, form: blank[type]() }); }}>Write a {noun} plan</Btn>
        <form onSubmit={look} className="flex gap-2">
          <input aria-label="Share code from another member" className={`${inputCls} uppercase`} value={code} maxLength={12} autoCapitalize="characters" autoCorrect="off" spellCheck={false}
            onChange={(e) => { setCode(e.target.value); setPreview(null); }} placeholder="Got a code?" />
          <Btn type="submit" kind="secondary" busy={busy === 'look'} disabled={code.trim().length < 8}>Open</Btn>
        </form>
      </Card>
      {preview && (
        <div className="space-y-2">
          <Card className="space-y-2">
            <Pill tone="info">{preview.mine ? 'Your own plan' : `Shared by ${preview.sharedByName || 'a member'}`}</Pill>
            <h3 className="text-lg font-extrabold text-gray-900 dark:text-gray-100">{preview.content.title}</h3>
            {preview.type !== type && <Muted>This is a {preview.type} plan. After saving, find it on the {preview.type === 'workout' ? 'Workout' : 'Diet'} tab.</Muted>}
            {!preview.mine && <Btn busy={busy === 'keep'} onClick={keep}>Save to my plans</Btn>}
          </Card>
          {preview.type === 'workout' ? <WorkoutBody plan={preview.content} /> : <DietBody plan={preview.content} />}
          <Muted>This plan was written by another member, not by your gym. {preview.content.disclaimer}</Muted>
        </div>
      )}
    </>
  );
}
