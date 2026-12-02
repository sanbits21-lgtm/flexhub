import { useState } from 'react';
import { Share, Text, View } from 'react-native';
import { Button, Card, ErrorText, Field, Muted, Pill, Section, Sheet } from './ui';
import { DietBody, WorkoutBody } from './PlanBody';
import { DietFields, WorkoutFields } from './PlanForm';
import { api, type DietPlan, type OwnPlan, type SharedPreview, type WorkoutPlan } from '../lib/api';
import { confirmAction } from '../lib/dialog';
import { useLoad } from '../lib/hooks';
import { blankDiet, blankWorkout, dietPayload, dietToForm, workoutPayload, workoutToForm, type DietForm, type PlanType, type WorkoutForm } from '../lib/planForm';
import { colors, radius } from '../lib/theme';

type Editing = { id: string | null; form: WorkoutForm | DietForm } | null;
const message = (e: unknown) => (e instanceof Error ? e.message : 'That did not work.');
const body = (type: PlanType, content: unknown) => (type === 'workout' ? <WorkoutBody plan={content as WorkoutPlan} /> : <DietBody plan={content as DietPlan} />);

// Plans the member writes, and passing them to other members of the gym with a code. Nobody sees a list of other members.
export function MyPlans({ type }: { type: PlanType }) {
  const { data, error, reload } = useLoad(() => api.get<{ plans: OwnPlan[] }>('/member-app/my-plans'));
  const [editing, setEditing] = useState<Editing>(null);
  const [viewing, setViewing] = useState<OwnPlan | null>(null);
  const [code, setCode] = useState('');
  const [preview, setPreview] = useState<SharedPreview | null>(null);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const mine = (data?.plans ?? []).filter((p) => p.type === type);

  const act = async (name: string, work: () => Promise<unknown>, done = '') => {
    setBusy(name); setProblem(null); setNote('');
    try { await work(); setNote(done); await reload(); } catch (e) { setProblem(message(e)); } finally { setBusy(''); }
  };
  const save = () => act('save', async () => {
    if (!editing) return;
    const content = type === 'workout' ? workoutPayload(editing.form as WorkoutForm) : dietPayload(editing.form as DietForm);
    if (editing.id) await api.put(`/member-app/my-plans/${editing.id}`, { content });
    else await api.post('/member-app/my-plans', { type, content });
    setEditing(null);
  }, 'Saved.');
  const shareCode = (p: OwnPlan, value: string) => { Share.share({ message: `My ${p.type} plan "${p.content.title}" on FitzyClub. Open the ${p.type === 'workout' ? 'Workout' : 'Diet'} tab and enter the code ${value}` }).catch(() => setNote(`Your code is ${value}`)); };
  const share = (p: OwnPlan) => act(`share-${p._id}`, () => api.post(`/member-app/my-plans/${p._id}/share`, {}), p.share ? 'The code now shows this version.' : 'Give this code to another member of your gym.');
  const stop = (p: OwnPlan) => act(`stop-${p._id}`, () => api.delete(`/member-app/my-plans/${p._id}/share`), 'Sharing stopped.');
  const remove = async (p: OwnPlan) => { if (await confirmAction('Delete this plan?', p.content.title, 'Delete')) await act(`del-${p._id}`, () => api.delete(`/member-app/my-plans/${p._id}`), 'Deleted.'); };
  const look = async () => {
    setBusy('look'); setProblem(null); setNote('');
    try { setPreview(await api.post<SharedPreview>('/member-app/shared-plans/preview', { code })); } catch (e) { setProblem(message(e)); } finally { setBusy(''); }
  };
  const keep = () => act('keep', async () => { await api.post('/member-app/shared-plans/save', { code }); setPreview(null); setCode(''); }, 'Saved to your plans.');

  return (
    <>
      <Section title={`Your own ${type} plans`} />
      <ErrorText>{editing || preview ? null : problem || error}</ErrorText>
      {note ? <Muted>{note}</Muted> : null}
      {mine.map((p) => (
        <Card key={p._id} style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ flex: 1, color: colors.ink, fontWeight: '800', fontSize: 17 }}>{p.content.title}</Text>
            {p.source === 'shared' && <Pill label={`From ${p.sharedByName || 'a member'}`} tone="info" />}
          </View>
          {p.share && (
            <View style={{ backgroundColor: colors.surface2, borderRadius: radius.md, padding: 12, gap: 6 }}>
              <Muted>Share code</Muted>
              <Text selectable style={{ color: colors.ink, fontSize: 24, fontWeight: '800', letterSpacing: 4 }}>{p.share.code}</Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Button title="Send code" small icon="share-social" onPress={() => shareCode(p, p.share!.code)} />
                <Button title="Stop sharing" small kind="ghost" busy={busy === `stop-${p._id}`} onPress={() => stop(p)} />
              </View>
            </View>
          )}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Button title="View" small kind="secondary" onPress={() => setViewing(p)} />
            <Button title="Edit" small kind="secondary" onPress={() => { setProblem(null); setEditing({ id: p._id, form: type === 'workout' ? workoutToForm(p.content as WorkoutPlan) : dietToForm(p.content as DietPlan) }); }} />
            <Button title={p.share ? 'Update shared copy' : 'Share'} small kind="secondary" busy={busy === `share-${p._id}`} onPress={() => share(p)} />
            <Button title="Delete" small kind="ghost" busy={busy === `del-${p._id}`} onPress={() => remove(p)} />
          </View>
        </Card>
      ))}
      <Card style={{ gap: 12 }}>
        <Button title={`Write a ${type} plan`} icon="create" onPress={() => { setProblem(null); setEditing({ id: null, form: type === 'workout' ? blankWorkout() : blankDiet() }); }} />
        <Field label="Got a code from another member?" value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} maxLength={12} placeholder="8 letters and numbers" />
        <Button title="Open shared plan" kind="secondary" disabled={code.trim().length < 8} busy={busy === 'look'} onPress={look} />
      </Card>

      <Sheet open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? 'Change your plan' : 'Write a plan'}>
        {editing && (type === 'workout'
          ? <WorkoutFields value={editing.form as WorkoutForm} onChange={(form) => setEditing({ ...editing, form })} />
          : <DietFields value={editing.form as DietForm} onChange={(form) => setEditing({ ...editing, form })} />)}
        <ErrorText>{problem}</ErrorText>
        <Button title="Save" busy={busy === 'save'} disabled={!editing?.form.title.trim()} onPress={save} />
      </Sheet>
      <Sheet open={!!viewing} onClose={() => setViewing(null)} title={viewing?.content.title}>
        {viewing && <View style={{ gap: 12 }}>{body(viewing.type, viewing.content)}<Muted>{viewing.content.disclaimer}</Muted></View>}
      </Sheet>
      <Sheet open={!!preview} onClose={() => setPreview(null)} title={preview?.content.title}>
        {preview && (
          <View style={{ gap: 12 }}>
            <Pill label={preview.mine ? 'Your own plan' : `Shared by ${preview.sharedByName || 'a member'}`} tone="info" />
            {preview.type !== type && <Muted>{`This is a ${preview.type} plan. After saving, find it on the ${preview.type === 'workout' ? 'Workout' : 'Diet'} tab.`}</Muted>}
            <ErrorText>{problem}</ErrorText>
            {!preview.mine && <Button title="Save to my plans" busy={busy === 'keep'} onPress={keep} />}
            {body(preview.type, preview.content)}
            <Muted>{`This plan was written by another member, not by your gym. ${preview.content.disclaimer}`}</Muted>
          </View>
        )}
      </Sheet>
    </>
  );
}
