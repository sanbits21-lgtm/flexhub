import { useState } from 'react';
import { Text, View } from 'react-native';
import { Card, Choice, EmptyState, LoadError, Loading, Muted, Pill, Screen } from '../../components/ui';
import { api, type BusyTimes } from '../../lib/api';
import { useLoad } from '../../lib/hooks';
import { colors } from '../../lib/theme';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'am' : 'pm'}`;
const LEVEL = { quiet: ['Quiet', 'success'], moderate: ['Moderate', 'warn'], busy: ['Busy', 'danger'] } as const;

// When the gym is busy, from its check-ins over the last weeks, so a member can choose when to come.
export default function Busy() {
  const { data, loading, error, reload } = useLoad(() => api.get<BusyTimes>('/member-app/busy'));
  const [picked, setPicked] = useState<number | null>(null);

  if (loading && !data) return <Loading />;
  const weekday = picked ?? data?.today ?? 0;
  const day = data?.days.find((d) => d.weekday === weekday);
  const now = data?.now;
  const bar = { quiet: colors.success, moderate: colors.warn, busy: colors.danger };

  return (
    <Screen title="Busy times" subtitle={data?.branchName} onRefresh={reload}>
      <LoadError message={error} onRetry={reload} />
      {data && now && (
        <>
          <Card style={{ gap: 8 }}>
            <Muted>Right now</Muted>
            {now.level ? <Pill label={LEVEL[now.level][0]} tone={LEVEL[now.level][1]} /> : <Muted>Not enough check-ins yet to say.</Muted>}
            {now.genderSplit && <Text style={{ color: colors.ink, fontSize: 15 }}>{`About ${now.genderSplit.femalePct}% women and ${now.genderSplit.malePct}% men in the gym.`}</Text>}
          </Card>
          {!data.enoughData ? <Card><EmptyState icon="time-outline" title="No pattern yet" text="Busy times appear once the gym has a few weeks of check-ins." /></Card> : (
            <>
              {weekday === data.today && data.quietest.length > 0 && (
                <Card><Text style={{ color: colors.ink, fontWeight: '700' }}>Quieter later today</Text><Muted>{data.quietest.map(hourLabel).join(', ')}</Muted></Card>
              )}
              <Choice value={String(weekday)} options={DAYS.map((label, i) => ({ value: String(i), label }))} onChange={(v) => setPicked(Number(v))} />
              <Card style={{ gap: 8 }}>
                <Text style={{ color: colors.ink, fontWeight: '700', marginBottom: 4 }}>{`A usual ${DAYS[weekday]}, over the last ${data.weeks} weeks`}</Text>
                {day?.hours.map((h) => {
                  const current = weekday === data.today && h.hour === data.hour;
                  return (
                    <View key={h.hour} accessible accessibilityLabel={`${hourLabel(h.hour)}: ${h.level ? LEVEL[h.label][0] : 'usually empty'}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Text style={{ width: 52, fontSize: 12, color: current ? colors.ink : colors.muted, fontWeight: current ? '800' : '500' }}>{hourLabel(h.hour)}</Text>
                      <View style={{ flex: 1, height: 10, borderRadius: 5, backgroundColor: colors.surface2, overflow: 'hidden' }}>
                        <View style={{ width: `${h.level ? Math.max(4, h.level) : 0}%`, height: 10, borderRadius: 5, backgroundColor: bar[h.label] }} />
                      </View>
                      <Text style={{ width: 64, textAlign: 'right', fontSize: 12, color: colors.muted }}>{h.level ? LEVEL[h.label][0] : '-'}</Text>
                    </View>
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
