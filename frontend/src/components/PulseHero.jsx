import { Link } from 'react-router-dom';

const hourName = (h) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'am' : 'pm'}`;

/** The hours worth drawing: the gym's usual 5 am to 10 pm, stretched if anyone came outside it. */
const span = (hours) => {
  const used = hours.filter((h) => h.count > 0).map((h) => h.hour);
  const from = Math.min(5, ...used);
  const to = Math.max(22, ...used);
  return hours.filter((h) => h.hour >= from && h.hour <= to);
};

/**
 * The brand-coloured block at the top of the home screen: what is happening now, the day's check-ins hour by hour, and the few
 * numbers beside it. `now` is the current hour (null when another day is shown: then every hour is in the past).
 */
export default function PulseHero({ title, note, stats = [], hours = [], now = null }) {
  const shown = span(hours);
  const peak = Math.max(1, ...shown.map((h) => h.count));
  const busiest = shown.reduce((best, h) => (h.count > best.count ? h : best), { count: 0 });
  const label = busiest.count ? `Check-ins by hour. Busiest at ${hourName(busiest.hour)} with ${busiest.count}.` : 'Check-ins by hour. None yet.';
  return (
    <section className="pulse-block flex flex-col gap-5 p-5 md:p-7" aria-label="Gym today">
      <div className="flex flex-wrap items-end justify-between gap-5">
        <div className="min-w-0">
          <h2 className="font-headline text-4xl font-bold leading-none tracking-tight md:text-6xl">{title}</h2>
          {note && <p className="mt-2 text-sm font-medium">{note}</p>}
        </div>
        <ul className="grid w-full grid-cols-2 gap-x-8 gap-y-3 sm:w-auto sm:grid-cols-4">
          {stats.map((s) => (
            <li key={s.label}>
              <Link to={s.to} className="block rounded-lg hover:underline">
                <span className="block text-sm font-medium">{s.label}</span>
                <span className="block font-headline text-2xl font-bold tabular-nums md:text-3xl">{s.value}</span>
                {s.hint && <span className="block text-xs">{s.hint}</span>}
              </Link>
            </li>
          ))}
        </ul>
      </div>
      {busiest.count > 0 && (
        <div>
          <div role="img" aria-label={label} className="flex h-24 items-end gap-1 md:h-32 md:gap-1.5">
            {shown.map((h) => (
              <div
                key={h.hour}
                title={`${hourName(h.hour)}: ${h.count}`}
                className="flex-1 rounded-md"
                style={{ height: `${Math.max(4, (h.count / peak) * 100)}%`, backgroundColor: 'currentColor', opacity: h.hour === now ? 1 : now !== null && h.hour > now ? 0.2 : 0.6 }}
              />
            ))}
          </div>
          <div className="mt-1.5 flex justify-between text-xs font-medium" aria-hidden="true">
            <span>{hourName(shown[0].hour)}</span>
            <span>{hourName(shown[shown.length - 1].hour)}</span>
          </div>
        </div>
      )}
    </section>
  );
}
