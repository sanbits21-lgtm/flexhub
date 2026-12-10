import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { ChevronDown, Headset } from 'lucide-react';
import { useMenu } from './navConfig';
import { supportHref } from './HelpCard';
import InstallButton from './InstallButton';

const pillClass = (on) => `inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-medium transition ${on ? 'bg-gray-900 text-white dark:bg-accent dark:text-accent-ink' : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-gray-100'}`;

function Group({ group, open, onToggle, onClose }) {
  const { pathname } = useLocation();
  const here = group.items.some((i) => pathname.startsWith(i.to));
  return (
    <div className="relative">
      <button type="button" onClick={onToggle} aria-haspopup="true" aria-expanded={open} className={pillClass(here)}>
        {group.label}<ChevronDown className={`h-4 w-4 transition ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <ul className="absolute left-0 top-full z-50 mt-2 w-64 rounded-2xl border border-gray-200 bg-white p-2 shadow-2xl dark:border-gray-600 dark:bg-gray-800">
          {group.items.map((i) => (
            <li key={i.to}>
              <Link to={i.to} onClick={onClose} aria-current={pathname.startsWith(i.to) ? 'page' : undefined} className={`flex min-h-[2.75rem] items-center gap-3 rounded-xl px-3 text-sm hover:bg-gray-100 dark:hover:bg-gray-700 ${pathname.startsWith(i.to) ? 'font-semibold text-gray-900 dark:text-accent' : 'text-gray-700 dark:text-gray-200'}`}>
                <i.icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />{i.label}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The menu across the top on a tablet or desktop: the daily pages as pills, everything else in a few named groups. */
export default function PillNav() {
  const { main, groups } = useMenu();
  const { pathname } = useLocation();
  const [open, setOpen] = useState('');
  const box = useRef(null);
  useEffect(() => { setOpen(''); }, [pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const outside = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(''); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(''); };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', esc); };
  }, [open]);
  const support = supportHref();

  return (
    <nav ref={box} aria-label="Main" className="hidden flex-wrap items-center gap-1 px-6 pb-3 md:flex">
      {main.map((l) => <NavLink key={l.to} to={l.to} end={l.to === '/'} className={({ isActive }) => pillClass(isActive)}>{l.label}</NavLink>)}
      {groups.map((g) => <Group key={g.label} group={g} open={open === g.label} onToggle={() => setOpen((v) => (v === g.label ? '' : g.label))} onClose={() => setOpen('')} />)}
      <div className="ml-auto flex items-center gap-2 empty:hidden">
        <div className="empty:hidden"><InstallButton /></div>
        {support && <a href={support} className={pillClass(false)}><Headset className="h-4 w-4" aria-hidden="true" />Help</a>}
      </div>
    </nav>
  );
}
