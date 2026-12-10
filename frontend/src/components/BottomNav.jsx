import { NavLink } from 'react-router-dom';
import { Menu } from 'lucide-react';
import { useMenu } from './navConfig';

const tab = (on) => `flex min-h-[3.25rem] flex-col items-center justify-center gap-0.5 rounded-2xl text-xs font-semibold ${on ? 'bg-gray-900 text-white dark:bg-accent dark:text-accent-ink' : 'text-gray-500 dark:text-gray-300'}`;

/** The phone's tab bar: the pages used all day within reach of a thumb, and "More" for the rest. */
export default function BottomNav({ onMore }) {
  const { tabs } = useMenu();
  return (
    <nav aria-label="Quick menu" className="fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white px-2 pt-2 pb-safe dark:border-gray-700 dark:bg-gray-950 md:hidden">
      <ul className="flex gap-1">
        {tabs.map((t) => (
          <li key={t.to} className="flex-1">
            <NavLink to={t.to} end={t.to === '/'} className={({ isActive }) => tab(isActive)}><t.icon className="h-5 w-5" aria-hidden="true" />{t.label}</NavLink>
          </li>
        ))}
        <li className="flex-1"><button type="button" onClick={onMore} className={`${tab(false)} w-full`}><Menu className="h-5 w-5" aria-hidden="true" />More</button></li>
      </ul>
    </nav>
  );
}
