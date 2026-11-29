import { useState } from 'react';
import { Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop, Text as SvgText } from 'react-native-svg';
import { colors } from '../lib/theme';

// Two small charts drawn with react-native-svg (already in the app), for the dashboard: a tiny line with no axes to sit beside a
// number, and a filled trend line with a few labels. They draw whatever numbers they are given and never divide by zero.

const line = (pts: { x: number; y: number }[]) => pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

const project = (values: number[], w: number, h: number, padX = 2, padTop = 4, padBottom = 4) => {
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? (w - padX * 2) / (values.length - 1) : 0;
  return values.map((v, i) => ({ x: padX + i * step, y: padTop + (1 - v / max) * (h - padTop - padBottom), v }));
};

export function Sparkline({ data, color = colors.accent, width = 96, height = 36 }: { data: number[]; color?: string; width?: number; height?: number }) {
  if (data.length < 2) return <View style={{ width, height }} />;
  const pts = project(data, width, height);
  const area = `${line(pts)} L${pts[pts.length - 1]!.x.toFixed(1)},${height} L${pts[0]!.x.toFixed(1)},${height} Z`;
  return (
    <Svg width={width} height={height} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Defs>
        <LinearGradient id="spark" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={color} stopOpacity={0.35} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </LinearGradient>
      </Defs>
      <Path d={area} fill="url(#spark)" />
      <Path d={line(pts)} stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" strokeLinecap="round" />
    </Svg>
  );
}

export function TrendArea({ data, height = 170, color = colors.accent, empty = 'Nothing to show yet.' }: { data: { label: string; value: number }[]; height?: number; color?: string; empty?: string }) {
  const [w, setW] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => setW(Math.floor(e.nativeEvent.layout.width));
  const total = data.reduce((n, d) => n + d.value, 0);
  if (total === 0) return <View style={{ height, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: colors.muted, fontSize: 14 }}>{empty}</Text></View>;

  const labelH = 20;
  const chartH = height - labelH;
  const pts = w ? project(data.map((d) => d.value), w, chartH, 10, 10, 6) : [];
  const max = Math.max(1, ...data.map((d) => d.value));
  // about five labels, whatever the number of points
  const every = Math.max(1, Math.ceil(data.length / 5));
  return (
    <View onLayout={onLayout} style={{ height }} accessibilityLabel={`Trend chart, ${total} in total, highest ${max}`}>
      {w > 0 && (
        <Svg width={w} height={height}>
          <Defs>
            <LinearGradient id="trend" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={color} stopOpacity={0.32} />
              <Stop offset="1" stopColor={color} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          {[0.25, 0.5, 0.75].map((f) => <Line key={f} x1={0} x2={w} y1={10 + (chartH - 16) * f} y2={10 + (chartH - 16) * f} stroke={colors.line} strokeWidth={1} />)}
          <Path d={`${line(pts)} L${pts[pts.length - 1]!.x.toFixed(1)},${chartH} L${pts[0]!.x.toFixed(1)},${chartH} Z`} fill="url(#trend)" />
          <Path d={line(pts)} stroke={color} strokeWidth={2.5} fill="none" strokeLinejoin="round" strokeLinecap="round" />
          {pts.map((p, i) => (p.v > 0 && data.length <= 24 ? <Circle key={i} cx={p.x} cy={p.y} r={3} fill={color} stroke={colors.card} strokeWidth={1} /> : null))}
          {data.map((d, i) => (i % every === 0 ? <SvgText key={i} x={Math.min(Math.max(pts[i]!.x, 12), w - 12)} y={height - 4} fontSize={11} fill={colors.muted} textAnchor="middle">{d.label}</SvgText> : null))}
        </Svg>
      )}
    </View>
  );
}
