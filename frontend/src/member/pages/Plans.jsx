import { useState } from 'react';
import { Link } from 'react-router-dom';
import { memberApi, errorText } from '../api';
import { useLoad } from '../useLoad';
import { Btn, Card, Choice, EmptyState, ErrorText, LoadState, Loading, Muted, Pill, Screen } from '../ui';
import { DietBody, WorkoutBody } from '../PlanBody';
import MyPlans from '../MyPlans';
import { useMemberAuth } from '../MemberAuth';
import { fmtDate } from '../format';

// Workout and Diet share one screen. Two sections: the plan a trainer or the manager wrote for
// this member (first, it is the one to follow), and the plan the member makes themselves.
export default function Plans({ type }) {
  const isWorkout = type === 'workout';
  const noun = isWorkout ? 'workout plan' : 'diet plan';
  const { can } = useMemberAuth();
  const { data, loading, error, stale, reload, setData } = useLoad('plans', () => memberApi.get('/member-app/plans').then((r) => r.data));
  const [days, setDays] = useState(3);
  const [busy, setBusy] = useState(false);
  const [genError, setGenError] = useState('');

  if (loading) return <Loading />;
  const stored = data?.[type] ?? null;
  const assigned = data?.[isWorkout ? 'assignedWorkout' : 'assignedDiet'] ?? null;
  const Body = isWorkout ? WorkoutBody : DietBody;

  const generate = async () => {
    setBusy(true);
    setGenError('');
    try {
      const res = await memberApi.post('/member-app/plans/generate', { type, daysPerWeek: isWorkout ? days : undefined });
      setData((prev) => ({ workout: null, diet: null, assignedWorkout: null, assignedDiet: null, ...(prev || {}), [type]: res.data }));
    } catch (err) {
      setGenError(errorText(err, 'Could not create a plan.'));
    } finally {
      setBusy(false);
    }
  };

  const view = (plan, pill) => (
    <>
      <Card className="space-y-2">
        {pill}
        <h2 className="text-2xl font-extrabold tracking-tight text-gray-900 dark:text-gray-100">{plan.content.title}</h2>
        {plan.content.summary ? <Muted>{plan.content.summary}</Muted> : null}
      </Card>
      <Body plan={plan.content} />
      <Muted>{plan.content.disclaimer}</Muted>
    </>
  );

  return (
    <Screen title={isWorkout ? 'Workout' : 'Diet'} subtitle={assigned ? 'From your trainer' : 'Made for you'}>
      <LoadState error={error} stale={stale} onRetry={reload} />

      {assigned && view(assigned, (
        <div className="flex items-center gap-2"><Pill tone="accent">{assigned.createdByName || 'Your trainer'}</Pill><Muted>{fmtDate(assigned.createdAt)}</Muted></div>
      ))}

      <Card className="space-y-3">
        <p className="font-bold text-gray-900 dark:text-gray-100">{assigned ? 'Or make your own' : `Your ${noun}`}</p>
        {isWorkout && (
          <Choice label="Days per week" value={String(days)} options={['1', '2', '3', '4', '5'].map((n) => ({ value: n, label: n }))} onChange={(v) => v && setDays(Number(v))} />
        )}
        <ErrorText>{genError}</ErrorText>
        <Btn busy={busy} kind={assigned ? 'secondary' : 'primary'} onClick={generate} className="w-full">{stored ? `Make a new ${noun}` : `Make my ${noun}`}</Btn>
        <Muted>Uses your profile and the equipment at your gym.</Muted>
        <Link to="/member/profile" className="text-sm font-medium text-accent-strong hover:underline dark:font-normal dark:text-blue-400">Update my profile</Link>
      </Card>

      {stored
        ? view(stored, <div className="flex items-center gap-2"><Pill tone="info">{stored.source === 'ai' ? 'Written by AI' : 'Built-in plan'}</Pill><Muted>{fmtDate(stored.createdAt)}</Muted></div>)
        : !busy && !assigned && <Card><EmptyState title={`No ${noun} yet`} text="Tap the button above to make one." /></Card>}

      {can('features:planSharing') && <MyPlans key={type} type={type} />}
    </Screen>
  );
}
