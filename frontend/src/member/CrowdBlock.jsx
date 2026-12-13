import { Link } from 'react-router-dom';
import { LEVEL, hourLabel } from './busy';

const HEADLINE = { quiet: "It's quiet now", moderate: 'Steady right now', busy: "It's busy now" };

/** The top of the member's home: how full the gym is now and today's usual pattern, so they can pick when to come. */
export default function CrowdBlock({ busy, stale }) {
  if (!busy?.enoughData) return null;
  const level = stale ? null : busy.now?.level;
  const hours = busy.days?.find((d) => d.weekday === busy.today)?.hours ?? [];
  if (!hours.length) return null;
  return (
    <Link to="/member/busy" className="pulse-block block space-y-3 p-5" aria-label={`Gym crowd. ${level ? LEVEL[level].text : 'Usual pattern for today'}. See busy times.`}>
      <p className="font-headline text-3xl font-bold leading-tight tracking-tight">{level ? HEADLINE[level] : "Today's usual crowd"}</p>
      {busy.quietest?.length > 0 && <p className="text-sm font-medium">Quieter later: {busy.quietest.map(hourLabel).join(', ')}</p>}
      <div aria-hidden="true">
        <div className="flex h-20 items-end gap-1">
          {hours.map((h) => (
            <span key={h.hour} className="flex-1 rounded" style={{ height: `${Math.max(5, h.level)}%`, backgroundColor: 'currentColor', opacity: h.hour === busy.hour ? 1 : h.hour < busy.hour ? 0.25 : 0.55 }} />
          ))}
        </div>
        <div className="mt-1 flex justify-between text-xs font-medium"><span>{hourLabel(hours[0].hour)}</span><span>{hourLabel(hours[hours.length - 1].hour)}</span></div>
      </div>
    </Link>
  );
}
