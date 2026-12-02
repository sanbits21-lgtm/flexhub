import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BarChart, Card, Choice, ErrorText, Muted } from './ui';
import { DateField } from './DateFields';
import { api, type Revenue } from '../lib/api';
import { rupees, cap } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { dayText, periodText, shiftDate, type RevenueView } from '../lib/revenuePeriod';
import { colors } from '../lib/theme';

const COMPARED = { day: 'vs the day before', week: 'vs the week before', month: 'vs the month before' };
const short = (v: number) => (v >= 100000 ? `${(v / 100000).toFixed(1)}L` : v >= 1000 ? `${Math.round(v / 1000)}k` : String(v));

// Money collected, day by day: a month (shown first), a week or a single day, for any date.
export function RevenueOverview({ scoped, branchId }: { scoped: (path: string) => string; branchId: string }) {
  const [view, setView] = useState<RevenueView>('month');
  const [date, setDate] = useState(''); // '' = today, as the branch sees it
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '';
  const { data, error } = useLoad(() => api.get<Revenue>(scoped(`/dashboard/revenue?view=${view}${valid ? `&date=${valid}` : ''}`)), [view, valid, branchId]);
  const shown = data && data.view === view ? data : null;
  const anchor = valid || shown?.today || data?.today || '';
  const atLatest = !!shown && shown.to >= shown.today;
  const arrow = (step: number, label: string, off: boolean) => (
    <Pressable onPress={() => setDate(shiftDate(view, anchor, step))} disabled={off || !anchor} accessibilityRole="button" accessibilityLabel={label} hitSlop={10} style={{ padding: 8, opacity: off ? 0.3 : 1 }}>
      <Ionicons name={step < 0 ? 'chevron-back' : 'chevron-forward'} size={22} color={colors.ink} />
    </Pressable>
  );
  const days = (shown?.days ?? []).filter((d) => !d.future);
  const top = Math.max(1, ...days.map((d) => d.amount));

  return (
    <Card style={{ gap: 10 }}>
      <Choice value={view} options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }]} onChange={setView} />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        {arrow(-1, `Previous ${view}`, false)}
        <Text style={{ flex: 1, textAlign: 'center', color: colors.ink, fontWeight: '700' }}>{shown ? periodText(shown) : ' '}</Text>
        {arrow(1, `Next ${view}`, atLatest)}
      </View>
      <DateField label={view === 'day' ? 'Day' : `Any day in the ${view}`} value={anchor} onChange={setDate} maximumDate={new Date()} />
      <ErrorText>{error}</ErrorText>
      {!shown ? <Muted>Loading...</Muted> : (
        <>
          <Text style={{ color: colors.ink, fontSize: 32, fontWeight: '800' }}>{rupees(shown.total)}</Text>
          <Muted>{`${shown.count} payment${shown.count === 1 ? '' : 's'}`}</Muted>
          {shown.changePct !== null && (
            <Text style={{ color: shown.changePct >= 0 ? colors.success : colors.danger, fontWeight: '700' }}>
              {`${shown.changePct >= 0 ? '↑' : '↓'} ${Math.abs(shown.changePct)}% ${COMPARED[view]}${shown.to >= shown.today ? ' so far' : ''}`}
            </Text>
          )}
          {view === 'week' && days.length > 0 && <BarChart data={days.map((d) => ({ label: dayText(d.date, { weekday: 'short' }), value: d.amount }))} format={short} />}
          {view === 'month' && days.length > 0 && (
            <View accessible accessibilityLabel={`Money collected each day, highest ${rupees(top)}. The days are listed below.`}>
              <Muted>{`Highest day ${rupees(top > 1 ? top : 0)}`}</Muted>
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 110, marginTop: 6 }}>
                {days.map((d) => (
                  <Pressable key={d.date} onPress={() => { setView('day'); setDate(d.date); }} style={{ flex: 1, height: '100%', justifyContent: 'flex-end' }}>
                    <View style={{ height: Math.max(2, (d.amount / top) * 110), borderTopLeftRadius: 3, borderTopRightRadius: 3, backgroundColor: d.amount ? colors.accent : colors.surface2 }} />
                  </Pressable>
                ))}
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
                <Text style={{ color: colors.faint, fontSize: 10 }}>{dayText(days[0]!.date, { day: 'numeric', month: 'short' })}</Text>
                <Text style={{ color: colors.faint, fontSize: 10 }}>{dayText(days[days.length - 1]!.date, { day: 'numeric', month: 'short' })}</Text>
              </View>
            </View>
          )}
          {view === 'day'
            ? (shown.payments ?? []).map((p) => (
              <View key={p._id} style={{ flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 8, gap: 8 }}>
                <Text style={{ flex: 1, color: colors.ink }} numberOfLines={1}>{`${p.member?.name ?? 'Member'} · ${cap(p.method)}`}</Text>
                <Text style={{ color: colors.ink, fontWeight: '700' }}>{rupees(p.amount)}</Text>
              </View>
            ))
            : shown.days.filter((d) => d.amount > 0).reverse().map((d) => (
              <Pressable key={d.date} onPress={() => { setView('day'); setDate(d.date); }} accessibilityRole="button" style={{ flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 8 }}>
                <Text style={{ color: colors.ink }}>{dayText(d.date, { weekday: 'short', day: 'numeric', month: 'short' })}</Text>
                <Text style={{ color: colors.ink, fontWeight: '700' }}>{rupees(d.amount)}</Text>
              </Pressable>
            ))}
          {shown.total === 0 && <Muted>{view === 'day' ? 'Nothing collected on this day.' : `Nothing collected in this ${view}.`}</Muted>}
        </>
      )}
    </Card>
  );
}
