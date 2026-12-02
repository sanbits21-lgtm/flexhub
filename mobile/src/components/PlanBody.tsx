import { Linking, Text, View } from 'react-native';
import { Button, Card, Muted, Pill, Stat, StatGrid } from './ui';
import type { DietPlan, WorkoutPlan } from '../lib/api';
import { say } from '../lib/dialog';
import { videoId } from '../lib/youtube';
import { colors } from '../lib/theme';

// Opens the video in the YouTube app (or the browser). Only addresses in the one form the server stores are offered.
function Video({ url, name }: { url?: string; name: string }) {
  if (!videoId(url)) return null;
  return (
    <View style={{ alignSelf: 'flex-start', marginTop: 4 }}>
      <Button title="Watch how to do it" kind="ghost" small icon="logo-youtube" onPress={() => { Linking.openURL(url!).catch(() => say('Could not open the video', `Search YouTube for ${name}.`)); }} />
    </View>
  );
}

export function WorkoutBody({ plan }: { plan: WorkoutPlan }) {
  return (
    <>
      {plan.days.map((d) => (
        <Card key={d.day} style={{ gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <Text style={{ color: colors.ink, fontSize: 17, fontWeight: '800', flexShrink: 1 }}>{d.focus}</Text>
            <Pill label={d.day} tone="accent" />
          </View>
          {d.exercises.map((e, i) => (
            <View key={`${e.name}-${i}`} style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.line }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={{ minWidth: 64, alignItems: 'center', paddingVertical: 6, borderRadius: 10, backgroundColor: colors.surface2 }}>
                  <Text style={{ color: colors.ink, fontWeight: '800', fontSize: 15 }}>{e.sets} x {e.reps}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.ink, fontSize: 15, fontWeight: '600' }}>{e.name}</Text>
                  <Muted>{[e.equipment, e.restSec ? `rest ${e.restSec}s` : '', e.notes].filter(Boolean).join(' | ')}</Muted>
                </View>
              </View>
              <Video url={e.videoUrl} name={e.name} />
            </View>
          ))}
        </Card>
      ))}
      {plan.notes?.length > 0 && (
        <Card>
          <Text style={{ color: colors.ink, fontWeight: '700', marginBottom: 6 }}>Good to know</Text>
          {plan.notes.map((n) => <Muted key={n}>{`- ${n}`}</Muted>)}
        </Card>
      )}
    </>
  );
}

export function DietBody({ plan }: { plan: DietPlan }) {
  return (
    <>
      <StatGrid>
        <Stat label="Calories / day" value={plan.caloriesTarget} tone="accent" />
        <Stat label="Protein / day" value={`${plan.proteinG} g`} />
      </StatGrid>
      {plan.meals.map((m) => (
        <Card key={m.name} style={{ gap: 4 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <Text style={{ color: colors.ink, fontSize: 17, fontWeight: '800', flexShrink: 1 }}>{m.name}</Text>
            <Text style={{ color: colors.link, fontWeight: '700' }}>{m.calories} kcal</Text>
          </View>
          {m.items.map((item) => <Text key={item} style={{ color: colors.ink, fontSize: 15 }}>{`•  ${item}`}</Text>)}
        </Card>
      ))}
      {plan.tips?.length > 0 && (
        <Card>
          <Text style={{ color: colors.ink, fontWeight: '700', marginBottom: 6 }}>Tips</Text>
          {plan.tips.map((t) => <Muted key={t}>{`- ${t}`}</Muted>)}
        </Card>
      )}
    </>
  );
}
