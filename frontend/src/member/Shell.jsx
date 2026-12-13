import { NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useMemberAuth } from './MemberAuth';
import { Icon, ICONS, Loading } from './ui';

const TABS = [
  { to: '/member', label: 'Today', icon: ICONS.home, end: true },
  { to: '/member/sessions', label: 'Sessions', icon: ICONS.calendar },
  { to: '/member/workout', label: 'Train', icon: ICONS.barbell },
  { to: '/member/diet', label: 'Eat', icon: ICONS.nutrition },
  { to: '/member/profile', label: 'Me', icon: ICONS.person },
];

// Signed-in frame: the page, and a bottom tab bar that stays put like a native app's. The bar
// pays back the phone's home-indicator inset (viewport-fit=cover in index.html).
export default function Shell() {
  const { ready, member } = useMemberAuth();
  const location = useLocation();
  if (!ready) return <Loading />;
  if (!member) return <Navigate to="/member/login" replace state={{ from: location.pathname }} />;

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <main className="max-w-lg mx-auto pb-24">
        <Outlet />
      </main>
      <nav aria-label="Member app" className="fixed bottom-0 inset-x-0 z-30 border-t border-gray-200 bg-white px-2 pt-2 dark:border-gray-700 dark:bg-gray-950">
        <ul className="max-w-lg mx-auto grid grid-cols-5 gap-1 pb-safe">
          {TABS.map((t) => (
            <li key={t.to}>
              <NavLink
                to={t.to}
                end={t.end}
                className={({ isActive }) => `flex min-h-[3.25rem] flex-col items-center justify-center gap-0.5 rounded-2xl text-[11px] font-bold ${isActive ? 'bg-gray-900 text-white dark:bg-accent dark:text-accent-ink' : 'text-gray-500 dark:text-gray-400'}`}
              >
                <Icon d={t.icon} className="w-6 h-6" />
                {t.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
