import { Link, NavLink } from 'react-router-dom';
import { X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import BrandLogo from './BrandLogo';
import InstallButton from './InstallButton';
import HelpCard from './HelpCard';
import { useBrand } from '../context/BrandContext';
import { useTheme } from '../context/ThemeContext';
import { useMenu } from './navConfig';

const linkClass = ({ isActive }) => `flex min-h-[2.75rem] items-center gap-3 rounded-full px-4 text-sm font-medium ${isActive ? 'bg-gray-900 text-white dark:bg-accent dark:text-accent-ink' : 'text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-800'}`;

/** The phone's full menu, opened from "More": every page, under the same group names as the desktop's top menu. */
export default function Sidebar({ isOpen = false, onClose = () => {} }) {
  const { user, subscription } = useAuth();
  const { brand } = useBrand();
  const { theme } = useTheme();
  const { main, groups } = useMenu();
  const onTrial = user?.role === 'tenant-admin' && subscription?.onTrial && !subscription.trialExpired;
  if (!isOpen) return null;
  const link = (l) => (
    <NavLink key={l.to} to={l.to} end={l.to === '/'} onClick={onClose} className={linkClass}>
      <l.icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" /><span className="truncate">{l.label}</span>
    </NavLink>
  );

  return (
    <div className="md:hidden">
      <div className="fixed inset-0 z-30 bg-black/50" onClick={onClose} />
      <aside className="inset-safe-y fixed inset-y-0 right-0 z-40 flex w-80 max-w-[85%] flex-col bg-white text-gray-700 dark:bg-gray-950 dark:text-gray-100">
        <div className="flex items-center justify-between px-5 py-4">
          <span className="min-w-0">
            <BrandLogo size={32} tagline={!brand?.customBrand} onDark={theme === 'dark'} />
            {brand?.customBrand && <span className="mt-1 block text-xs font-medium text-gray-500 dark:text-gray-300">Powered by FitzyClub</span>}
          </span>
          <button type="button" onClick={onClose} aria-label="Close menu" className="rounded-lg p-2 text-gray-500 hover:text-gray-900 dark:hover:text-gray-100"><X className="h-5 w-5" /></button>
        </div>
        <nav aria-label="All pages" className="flex-1 space-y-1 overflow-y-auto px-3 pb-4">
          {main.map(link)}
          {groups.map((g) => (
            <div key={g.label} className="space-y-1 pt-3">
              <p className="px-4 text-xs font-semibold text-gray-500 dark:text-gray-400">{g.label}</p>
              {g.items.map(link)}
            </div>
          ))}
          <div className="pt-4"><HelpCard /></div>
        </nav>
        <div className="space-y-3 border-t border-gray-200 p-4 empty:hidden dark:border-gray-700">
          {onTrial && (
            <Link to="/billing" onClick={onClose} className="block text-sm font-semibold text-gray-900 dark:text-gray-100">
              Free trial: {subscription.daysLeft} day{subscription.daysLeft === 1 ? '' : 's'} left. Choose a plan →
            </Link>
          )}
          <div className="empty:hidden"><InstallButton /></div>
        </div>
      </aside>
    </div>
  );
}
