import { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import {
  BarChart3, Building, Building2, CalendarCheck, CreditCard, Dumbbell, LayoutDashboard, Landmark, Package, Palette,
  QrCode, ScrollText, Settings, ShieldCheck, Star, Tags, UserCog, Users, Wallet, X, ChevronLeft, ChevronRight, Megaphone, MessageCircle, Receipt, Banknote, Gem, BadgeCheck, ScanLine,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import BrandLogo from './BrandLogo';
import BrandMark from './BrandMark';
import { LogoMark } from './Logo';
import InstallButton from './InstallButton';
import HelpCard from './HelpCard';
import { useBrand } from '../context/BrandContext';
import { useTheme } from '../context/ThemeContext';
import { useFeature } from '../hooks/useFeature';

const NAV_BY_ROLE = {
  'super-admin': [
    { to: '/platform-admins', label: 'Platform Admins', icon: ShieldCheck },
    { to: '/tenants', label: 'Tenants', icon: Building },
    { to: '/packages', label: 'Packages', icon: Package },
    { to: '/billing-orders', label: 'Payments to confirm', icon: BadgeCheck },
    { to: '/audit-logs', label: 'Audit Log', icon: ScrollText },
    { to: '/platform-settings', label: 'Platform Settings', icon: Settings },
  ],
  'platform-admin': [
    { to: '/tenants', label: 'Tenants', icon: Building },
    { to: '/packages', label: 'Packages', icon: Package },
    { to: '/billing-orders', label: 'Payments to confirm', icon: BadgeCheck },
    { to: '/audit-logs', label: 'Audit Log', icon: ScrollText },
  ],
  'tenant-admin': [
    { to: '/attendance', label: 'Attendance', icon: CalendarCheck, feature: 'pages:attendance' },
    { to: '/members', label: 'Members', icon: Users },
    { to: '/branches', label: 'Branches', icon: Building2 },
    { to: '/member-app-qr', label: 'Member App QR', icon: QrCode },
    { to: '/scan', label: 'Scan pass', icon: ScanLine, feature: 'features:qrCheckIn' },
    { to: '/ratings', label: 'Ratings', icon: Star, feature: 'features:ratings' },
    { to: '/equipment', label: 'Equipment', icon: Dumbbell },
    { to: '/trainers', label: 'Trainers', icon: UserCog },
    { to: '/trainer-report', label: 'Trainer Collections & Salary', icon: Wallet },
    { to: '/membership-plans', label: 'Membership Plans', icon: Tags },
    { to: '/payments', label: 'Payments', icon: CreditCard },
    { to: '/renewals', label: 'Renewal payments', icon: BadgeCheck, feature: 'features:memberRenewal' },
    { to: '/expenses', label: 'Expenses', icon: Receipt, feature: 'pages:expenses' },
    { to: '/payroll', label: 'Payroll', icon: Banknote, feature: 'pages:expenses' },
    { to: '/announcements', label: 'Announcements', icon: Megaphone, feature: 'features:announcements' },
    { to: '/whatsapp', label: 'WhatsApp', icon: MessageCircle, feature: 'features:whatsappBulk' },
    { to: '/reports', label: 'Reports', icon: BarChart3 },
    { to: '/billing', label: 'Billing', icon: Gem },
    { to: '/payment-settings', label: 'Payment Settings', icon: Landmark },
    { to: '/branding', label: 'Branding & Address', icon: Palette },
  ],
  'branch-manager': [
    { to: '/members', label: 'Members', icon: Users },
    { to: '/member-app-qr', label: 'Member App QR', icon: QrCode },
    { to: '/scan', label: 'Scan pass', icon: ScanLine, feature: 'features:qrCheckIn' },
    { to: '/ratings', label: 'Ratings', icon: Star, feature: 'features:ratings' },
    { to: '/trainers', label: 'Trainers', icon: UserCog },
    { to: '/equipment', label: 'Equipment', icon: Dumbbell },
    { to: '/attendance', label: 'Attendance', icon: CalendarCheck },
    { to: '/payments', label: 'Payments', icon: CreditCard },
    { to: '/renewals', label: 'Renewal payments', icon: BadgeCheck, feature: 'features:memberRenewal' },
    { to: '/expenses', label: 'Expenses', icon: Receipt, feature: 'pages:expenses' },
    { to: '/announcements', label: 'Announcements', icon: Megaphone, feature: 'features:announcements' },
    { to: '/whatsapp', label: 'WhatsApp', icon: MessageCircle, feature: 'features:whatsappBulk' },
  ],
  trainer: [
    { to: '/my-members', label: 'My Members', icon: Users },
  ],
};

const COLLAPSED_KEY = 'fitzy:menu-collapsed';
// With no choice made yet the menu starts as a slim rail on tablets, so the page keeps its width.
const readCollapsed = () => { try { const saved = localStorage.getItem(COLLAPSED_KEY); return saved === null ? window.innerWidth < 1024 : saved === '1'; } catch { return false; } };

// `slim` is the icon-only desktop menu; on a phone the menu is a drawer and always shows labels.
const linkClass = (slim) => ({ isActive }) => `flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${slim ? 'md:justify-center md:px-0' : ''} ${isActive ? 'bg-accent-strong text-white dark:bg-accent dark:text-accent-ink' : 'text-gray-500 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-gray-100'}`;

export default function Sidebar({ isOpen = false, onClose = () => {} }) {
  const { user, subscription } = useAuth();
  const { brand } = useBrand();
  const { theme } = useTheme();
  const { features } = useAuth();
  const canBrand = useFeature('features:branding');
  // A page whose feature the gym does not have is left out of the menu (a link to a page that only says "not included" is noise).
  const links = (NAV_BY_ROLE[user?.role] || []).filter((l) => (l.to !== '/branding' || canBrand) && (!l.feature || !features || features[l.feature] !== false));
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const toggle = () => setCollapsed((c) => {
    try { localStorage.setItem(COLLAPSED_KEY, c ? '0' : '1'); } catch { /* convenience only */ }
    return !c;
  });
  const hideWhenSlim = collapsed ? 'md:hidden' : '';
  const onTrial = user?.role === 'tenant-admin' && subscription?.onTrial && !subscription.trialExpired;

  return (
    <>
      {isOpen && <div className="fixed inset-0 z-30 bg-black/50 md:hidden" onClick={onClose} />}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-72 shrink-0 flex-col border-r border-gray-200 bg-white text-gray-700 dark:border-gray-600 dark:bg-gray-950 dark:text-gray-100
          transform transition-transform duration-200 ease-in-out
          ${isOpen ? 'translate-x-0' : '-translate-x-full'}
          md:sticky md:top-0 md:h-screen md:translate-x-0 ${collapsed ? 'md:w-[4.75rem]' : 'md:w-60'}`}
      >
        <button
          type="button"
          onClick={toggle}
          aria-label={collapsed ? 'Expand menu' : 'Collapse menu'}
          aria-expanded={!collapsed}
          title={collapsed ? 'Expand menu' : 'Collapse menu'}
          className="absolute -right-3 top-7 z-50 hidden h-6 w-6 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 shadow-sm hover:bg-gray-100 hover:text-gray-900 dark:border-white/10 dark:bg-gray-800 dark:text-gray-300 dark:shadow dark:hover:bg-gray-700 dark:hover:text-white md:flex"
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
        <div className={`flex items-center justify-between px-5 pb-4 pt-5 ${collapsed ? 'md:justify-center md:px-0' : ''}`}>
          <span className={`min-w-0 ${hideWhenSlim}`}>
            <BrandLogo size={36} tagline={!brand?.customBrand} onDark={theme === 'dark'} />
            {brand?.customBrand && <span className="mt-1 block text-xs font-medium text-gray-500 dark:text-gray-300">Powered by FitzyClub</span>}
          </span>
          {collapsed && <span className="hidden md:block">{brand?.customBrand ? <BrandMark brand={brand} size={36} /> : <LogoMark size={40} />}</span>}
          <button onClick={onClose} aria-label="Close menu" className="rounded-lg p-1 text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100 md:hidden"><X className="h-5 w-5" /></button>
        </div>

        <nav aria-label="Main" className="flex-1 space-y-1 overflow-y-auto px-4 py-2">
          <NavLink to="/" end onClick={onClose} className={linkClass(collapsed)} title={collapsed ? 'Dashboard' : undefined}><LayoutDashboard className="h-[18px] w-[18px] shrink-0" aria-hidden="true" /><span className={hideWhenSlim}>Dashboard</span></NavLink>
          {links.map((link) => (
            <NavLink key={link.to} to={link.to} onClick={onClose} className={linkClass(collapsed)} title={collapsed ? link.label : undefined}>
              <link.icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
              <span className={`truncate ${hideWhenSlim}`}>{link.label}</span>
            </NavLink>
          ))}
          <div className={`pt-4 ${hideWhenSlim}`}><HelpCard /></div>
        </nav>

        <div className="space-y-3 border-t border-gray-200 p-4 dark:border-gray-600">
          {onTrial && (
            <div className={`rounded-xl border border-gray-200 bg-gray-100/60 p-3 dark:border-gray-600 dark:bg-gray-800 ${hideWhenSlim}`}>
              <div className="flex items-center justify-between gap-2 text-xs font-medium">
                <span className="text-gray-500 dark:text-gray-300">Free trial</span>
                <span className="tabular-nums text-accent-strong dark:text-accent">{subscription.daysLeft} day{subscription.daysLeft === 1 ? '' : 's'} left</span>
              </div>
              <Link to="/billing" onClick={onClose} className="mt-1 inline-block text-sm font-semibold text-gray-900 hover:underline dark:text-gray-100">Choose a plan →</Link>
            </div>
          )}
          <div className={`empty:hidden ${hideWhenSlim}`}><InstallButton /></div>
        </div>
      </aside>
    </>
  );
}
