import { useState } from 'react';
import { memberApi } from '../api';
import { useLoad } from '../useLoad';
import { Card, EmptyState, LoadState, Loading, Muted, Pill, Screen } from '../ui';
import { LEVEL, WEEKDAYS, hourLabel } from '../busy';

const BAR = { quiet: 'bg-emerald-500', moderate: 'bg-amber-500', busy: 'bg-red-500' };

// When the gym is busy, from its check-ins over the last weeks, so a member can choose when to come.
export default function Busy() {
  const { data, loading, error, stale, reload } = useLoad('busy', () => memberApi.get('/member-app/busy').then((r) => r.data));
  const [picked, setPicked] = useState(null);

  if (loading) return <Loading />;
  const weekday = picked ?? data?.today ?? 0;
  const day = data?.days?.find((d) => d.weekday === weekday);
  const now = data?.now;

  return (
    <Screen title="Busy times" subtitle={data?.branchName}>
      <LoadState error={error} stale={stale} onRetry={reload} />
      {data && (
        <>
          <Card className="space-y-2">
            <Muted>Right now{stale ? ' (when you were last online)' : ''}</Muted>
            {now.level ? <p className="text-2xl font-extrabold text-gray-900 dark:text-gray-100"><Pill tone={LEVEL[now.level].tone}>{LEVEL[now.level].text}</Pill></p> : <p className="text-gray-900 dark:text-gray-100">Not enough check-ins yet to say.</p>}
            {now.genderSplit && !stale && (
              <p className="text-sm text-gray-900 dark:text-gray-100">About {now.genderSplit.femalePct}% women and {now.genderSplit.malePct}% men in the gym.</p>
            )}
          </Card>

          {!data.enoughData ? <Card><EmptyState title="No pattern yet" text="Busy times appear once the gym has a few weeks of check-ins." /></Card> : (
            <>
              {weekday === data.today && data.quietest.length > 0 && (
                <Card>
                  <p className="font-bold text-gray-900 dark:text-gray-100">Quieter later today</p>
                  <Muted>{data.quietest.map(hourLabel).join(', ')}</Muted>
                </Card>
              )}
              <div className="grid grid-cols-7 gap-1" role="tablist" aria-label="Day of the week">
                {WEEKDAYS.map((name, i) => (
                  <button key={name} type="button" role="tab" aria-selected={weekday === i} onClick={() => setPicked(i)}
                    className={`rounded-xl py-2 text-xs font-bold ${weekday === i ? 'bg-accent-strong text-white dark:bg-accent dark:text-accent-ink' : 'bg-white text-gray-600 dark:bg-gray-800 dark:text-gray-300'}`}>
                    {name}
                  </button>
                ))}
              </div>
              <Card className="space-y-1.5">
                <p className="mb-1 text-sm font-semibold text-gray-900 dark:text-gray-100">A usual {WEEKDAYS[weekday]}, over the last {data.weeks} weeks</p>
                {day?.hours.map((h) => {
                  const current = weekday === data.today && h.hour === data.hour;
                  return (
                    <div key={h.hour} className="flex items-center gap-2" aria-label={`${hourLabel(h.hour)}: ${h.level ? LEVEL[h.label].text : 'usually empty'}`}>
                      <span className={`w-14 shrink-0 text-xs ${current ? 'font-extrabold text-gray-900 dark:text-gray-100' : 'text-gray-500 dark:text-gray-400'}`}>{hourLabel(h.hour)}</span>
                      <span className="h-3 flex-1 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700">
                        <span className={`block h-full rounded-full ${BAR[h.label]}`} style={{ width: `${h.level ? Math.max(4, h.level) : 0}%` }} />
                      </span>
                      <span className="w-16 shrink-0 text-right text-xs text-gray-500 dark:text-gray-400">{h.level ? LEVEL[h.label].text : '-'}</span>
                    </div>
                  );
                })}
              </Card>
            </>
          )}
        </>
      )}
    </Screen>
  );
}
