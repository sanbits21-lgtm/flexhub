import {
  BarChart3, Building, Building2, CalendarCheck, CreditCard, Dumbbell, LayoutDashboard, Landmark, Package, Palette,
  QrCode, ScrollText, Settings, ShieldCheck, Star, Tags, UserCog, Users, Wallet, Megaphone, MessageCircle, Receipt, Banknote, Gem, BadgeCheck, ScanLine,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useFeature } from '../hooks/useFeature';

// Every menu in the app (the pills across the top, the phone's tab bar and its drawer) is drawn from this one list.
const page = (to, label, icon, feature) => ({ to, label, icon, feature });

const HOME = page('/', 'Today', LayoutDashboard);
const MEMBERS = page('/members', 'Members', Users);
const ATTENDANCE = page('/attendance', 'Attendance', CalendarCheck, 'pages:attendance');
const PAYMENTS = page('/payments', 'Payments', CreditCard);
const SCAN = page('/scan', 'Scan pass', ScanLine, 'features:qrCheckIn');
const RENEWALS = page('/renewals', 'Renewal payments', BadgeCheck, 'features:memberRenewal');
const EXPENSES = page('/expenses', 'Expenses', Receipt, 'pages:expenses');
const TRAINERS = page('/trainers', 'Trainers', UserCog);
const EQUIPMENT = page('/equipment', 'Equipment', Dumbbell);
const RATINGS = page('/ratings', 'Ratings', Star, 'features:ratings');
const APP_QR = page('/member-app-qr', 'Member App QR', QrCode);
const ANNOUNCEMENTS = page('/announcements', 'Announcements', Megaphone, 'features:announcements');
const WHATSAPP = page('/whatsapp', 'WhatsApp', MessageCircle, 'features:whatsappBulk');

// `main` is always in sight; `groups` are one press away. `tabs` are the paths that get a place on a phone's tab bar.
const MENUS = {
  'super-admin': {
    main: [HOME, page('/platform-admins', 'Platform Admins', ShieldCheck), page('/tenants', 'Tenants', Building), page('/packages', 'Packages', Package), page('/billing-orders', 'Payments to confirm', BadgeCheck), page('/audit-logs', 'Audit Log', ScrollText), page('/platform-settings', 'Platform Settings', Settings)],
    groups: [],
    tabs: ['/', '/tenants', '/billing-orders'],
  },
  'platform-admin': {
    main: [HOME, page('/tenants', 'Tenants', Building), page('/packages', 'Packages', Package), page('/billing-orders', 'Payments to confirm', BadgeCheck), page('/audit-logs', 'Audit Log', ScrollText)],
    groups: [],
    tabs: ['/', '/tenants', '/billing-orders'],
  },
  'tenant-admin': {
    main: [HOME, MEMBERS, ATTENDANCE, PAYMENTS],
    groups: [
      { label: 'Gym', items: [SCAN, TRAINERS, EQUIPMENT, page('/membership-plans', 'Membership Plans', Tags), page('/branches', 'Branches', Building2), RATINGS] },
      { label: 'Money', items: [RENEWALS, EXPENSES, page('/payroll', 'Payroll', Banknote, 'pages:expenses'), page('/trainer-report', 'Trainer Collections & Salary', Wallet), page('/reports', 'Reports', BarChart3)] },
      { label: 'Engage', items: [ANNOUNCEMENTS, WHATSAPP] },
      { label: 'Setup', items: [page('/billing', 'Billing', Gem), page('/payment-settings', 'Payment Settings', Landmark), page('/branding', 'Branding & Address', Palette, 'features:branding'), APP_QR] },
    ],
    tabs: ['/', '/members', '/payments'],
  },
  'branch-manager': {
    main: [HOME, MEMBERS, ATTENDANCE, PAYMENTS],
    groups: [
      { label: 'Gym', items: [SCAN, TRAINERS, EQUIPMENT, RATINGS, APP_QR] },
      { label: 'Money', items: [RENEWALS, EXPENSES] },
      { label: 'Engage', items: [ANNOUNCEMENTS, WHATSAPP] },
    ],
    tabs: ['/', '/members', '/payments'],
  },
  trainer: {
    main: [HOME, page('/my-members', 'My Members', Users)],
    groups: [],
    tabs: ['/', '/my-members'],
  },
};

/** The signed-in person's menu, without the pages their gym's plan does not include. */
export function useMenu() {
  const { user, features } = useAuth();
  const canBrand = useFeature('features:branding');
  const menu = MENUS[user?.role] || { main: [HOME], groups: [], tabs: ['/'] };
  // A page whose feature the gym does not have is left out (a link to a page that only says "not included" is noise).
  const has = (l) => (l.to !== '/branding' || canBrand) && (!l.feature || !features || features[l.feature] !== false);
  const main = menu.main.filter(has);
  const groups = menu.groups.map((g) => ({ ...g, items: g.items.filter(has) })).filter((g) => g.items.length);
  return { main, groups, tabs: main.filter((l) => menu.tabs.includes(l.to)) };
}
