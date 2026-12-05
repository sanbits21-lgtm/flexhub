import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { useTheme } from '../context/ThemeContext';
import { useChartColors } from '../utils/chartColors';
import { CHART_INK } from '../utils/chartInk';
import Widget from './Widget';
import { card, heading } from './ui';

export default function BarChartCard({ title, data, dataKey, xKey = 'month', valueFormatter, height = 220, fill = false, className = '' }) {
  const { theme } = useTheme();
  const ink = CHART_INK[theme];
  const { accent } = useChartColors(); // one series to a chart, so it wears the gym's colour
  const fmt = valueFormatter || ((v) => v);
  const chart = (
    <ResponsiveContainer width="100%" height={fill ? '100%' : height}>
        <BarChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={ink.grid} />
          <XAxis dataKey={xKey} tick={{ fill: ink.muted, fontSize: 12 }} axisLine={{ stroke: ink.border }} tickLine={false} />
          <YAxis tick={{ fill: ink.muted, fontSize: 12 }} axisLine={false} tickLine={false} allowDecimals={false} tickFormatter={fmt} width={48} />
          <Tooltip
            cursor={{ fill: ink.cursor }}
            contentStyle={{ background: ink.tooltip, border: `1px solid ${ink.border}`, borderRadius: 8, fontSize: 12 }}
            labelStyle={{ color: ink.muted }}
            formatter={(value) => [fmt(value), title]}
          />
          <Bar dataKey={dataKey} fill={accent} radius={[4, 4, 0, 0]} maxBarSize={24} />
        </BarChart>
      </ResponsiveContainer>
  );
  if (!fill) {
    return (
      <div className={card}>
        <h3 className={`${heading} mb-3`}>{title}</h3>
        {chart}
      </div>
    );
  }
  // fill: sized by the surrounding Widget. The absolutely-positioned box gives
  // ResponsiveContainer a definite pixel height to measure; "100%" inside a flex item
  // does not reliably resolve.
  return (
    <Widget title={title} className={className} bodyClassName="relative overflow-hidden">
      <div className="absolute inset-0 px-2 pb-2">{chart}</div>
    </Widget>
  );
}
