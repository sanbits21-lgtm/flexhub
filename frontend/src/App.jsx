import { Suspense, lazy, useState } from 'react';
import { BrowserRouter, Navigate, Routes, Route, useLocation } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import RoleRoute from './components/RoleRoute';
import FeatureRoute from './components/FeatureRoute';
import Sidebar from './components/Sidebar';
import BottomNav from './components/BottomNav';
import TrialBanner from './components/TrialBanner';
import TopBar from './components/TopBar';

import Login from './pages/Login';
import LoadBoundary from './components/LoadBoundary';

// Each page is fetched when it is first opened, so signing in does not wait for charts, spreadsheets and every other screen. Only
// the sign-in page is part of the first download. The member app is its own section: members never need the staff pages.
const MemberApp = lazy(() => import('./member/MemberApp'));
const Signup = lazy(() => import('./pages/Signup'));
const VerifyEmail = lazy(() => import('./pages/VerifyEmail'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const PlatformSettings = lazy(() => import('./pages/platform/PlatformSettings'));
const Packages = lazy(() => import('./pages/platform/Packages'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const PlatformAdmins = lazy(() => import('./pages/platform/PlatformAdmins'));
const Tenants = lazy(() => import('./pages/platform/Tenants'));
const Workspace = lazy(() => import('./pages/platform/Workspace'));
const PlatformDashboard = lazy(() => import('./pages/platform/PlatformDashboard'));
const AuditLogs = lazy(() => import('./pages/platform/AuditLogs'));
const Branches = lazy(() => import('./pages/tenant/Branches'));
const MembershipPlans = lazy(() => import('./pages/tenant/MembershipPlans'));
const TrainerReport = lazy(() => import('./pages/tenant/TrainerReport'));
const Reports = lazy(() => import('./pages/tenant/Reports'));
const PaymentSettings = lazy(() => import('./pages/tenant/PaymentSettings'));
const Branding = lazy(() => import('./pages/tenant/Branding'));
const Members = lazy(() => import('./pages/branch/Members'));
const Trainers = lazy(() => import('./pages/branch/Trainers'));
const Equipment = lazy(() => import('./pages/branch/Equipment'));
const Attendance = lazy(() => import('./pages/branch/Attendance'));
const Payments = lazy(() => import('./pages/branch/Payments'));
const MyMembers = lazy(() => import('./pages/trainer/MyMembers'));
const MemberAppQr = lazy(() => import('./pages/branch/MemberAppQr'));
const Ratings = lazy(() => import('./pages/branch/Ratings'));
const Expenses = lazy(() => import('./pages/tenant/Expenses'));
const Payroll = lazy(() => import('./pages/tenant/Payroll'));
const Announcements = lazy(() => import('./pages/branch/Announcements'));
const WhatsApp = lazy(() => import('./pages/branch/WhatsApp'));
const Billing = lazy(() => import('./pages/tenant/Billing'));
const RenewalRequests = lazy(() => import('./pages/branch/RenewalRequests'));
const ScanPass = lazy(() => import('./pages/branch/ScanPass'));
const PaymentsToConfirm = lazy(() => import('./pages/platform/PaymentsToConfirm'));

function PageLoading() {
  return <div className="p-8 text-center text-sm text-gray-500 dark:text-gray-400">Loading...</div>;
}

// Waits for a page to arrive, and offers a reload if it cannot be fetched. `resetKey` clears that message on the next page.
function PageSlot({ children }) {
  const { pathname } = useLocation();
  return (
    <LoadBoundary resetKey={pathname}>
      <Suspense fallback={<PageLoading />}>{children}</Suspense>
    </LoadBoundary>
  );
}

function AppLayout({ children }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <div className="flex min-h-screen min-w-0 flex-col pb-24 md:pb-0">
        <TopBar />
        <TrialBanner />
        <main className="flex-1 min-w-0"><PageSlot>{children}</PageSlot></main>
      </div>
      <BottomNav onMore={() => setSidebarOpen(true)} />
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/member/*" element={<PageSlot><MemberApp /></PageSlot>} />
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<PageSlot><Signup /></PageSlot>} />
          <Route path="/verify-email" element={<PageSlot><VerifyEmail /></PageSlot>} />
          <Route path="/forgot-password" element={<PageSlot><ForgotPassword /></PageSlot>} />
          <Route path="/reset-password" element={<PageSlot><ResetPassword /></PageSlot>} />
          <Route path="/packages" element={<RoleRoute allow={['super-admin', 'platform-admin']}><AppLayout><Packages /></AppLayout></RoleRoute>} />
          <Route path="/platform-settings" element={<RoleRoute allow={['super-admin']}><AppLayout><PlatformSettings /></AppLayout></RoleRoute>} />

          <Route path="/" element={<RoleRoute><AppLayout><Dashboard /></AppLayout></RoleRoute>} />
          {/* The same home screen. The public landing page lives at "/" on the main address, so signed-in people are sent here. */}
          <Route path="/dashboard" element={<RoleRoute><AppLayout><Dashboard /></AppLayout></RoleRoute>} />

          <Route path="/platform-admins" element={<RoleRoute allow={['super-admin']}><AppLayout><PlatformAdmins /></AppLayout></RoleRoute>} />
          <Route path="/tenants" element={<RoleRoute allow={['super-admin', 'platform-admin']}><AppLayout><Tenants /></AppLayout></RoleRoute>} />
          <Route path="/tenants/:id/workspace" element={<RoleRoute allow={['super-admin', 'platform-admin']}><AppLayout><Workspace /></AppLayout></RoleRoute>} />
          <Route path="/platform-dashboard" element={<RoleRoute allow={['super-admin', 'platform-admin']}><AppLayout><PlatformDashboard /></AppLayout></RoleRoute>} />
          <Route path="/audit-logs" element={<RoleRoute allow={['super-admin', 'platform-admin']}><AppLayout><AuditLogs /></AppLayout></RoleRoute>} />

          <Route path="/branches" element={<RoleRoute allow={['tenant-admin']}><AppLayout><Branches /></AppLayout></RoleRoute>} />
          <Route path="/trainer-report" element={<RoleRoute allow={['tenant-admin']}><AppLayout><FeatureRoute feature="pages:trainerReport"><TrainerReport /></FeatureRoute></AppLayout></RoleRoute>} />
          <Route path="/reports" element={<RoleRoute allow={['tenant-admin']}><AppLayout><FeatureRoute feature="pages:reports"><Reports /></FeatureRoute></AppLayout></RoleRoute>} />
          <Route path="/payment-settings" element={<RoleRoute allow={['tenant-admin']}><AppLayout><FeatureRoute feature="pages:paymentSettings"><PaymentSettings /></FeatureRoute></AppLayout></RoleRoute>} />
          <Route path="/branding" element={<RoleRoute allow={['tenant-admin']}><AppLayout><FeatureRoute feature="features:branding"><Branding /></FeatureRoute></AppLayout></RoleRoute>} />
          <Route path="/membership-plans" element={<RoleRoute allow={['tenant-admin', 'branch-manager']}><AppLayout><MembershipPlans /></AppLayout></RoleRoute>} />

          <Route path="/members" element={<RoleRoute allow={['branch-manager', 'tenant-admin']}><AppLayout><Members /></AppLayout></RoleRoute>} />
          <Route path="/trainers" element={<RoleRoute allow={['branch-manager', 'tenant-admin']}><AppLayout><Trainers /></AppLayout></RoleRoute>} />
          <Route path="/equipment" element={<RoleRoute allow={['branch-manager', 'tenant-admin']}><AppLayout><FeatureRoute feature="pages:equipment"><Equipment /></FeatureRoute></AppLayout></RoleRoute>} />
          <Route path="/attendance" element={<RoleRoute allow={['branch-manager', 'tenant-admin', 'trainer']}><AppLayout><FeatureRoute feature="pages:attendance"><Attendance /></FeatureRoute></AppLayout></RoleRoute>} />
          <Route path="/payments" element={<RoleRoute allow={['branch-manager', 'tenant-admin']}><AppLayout><Payments /></AppLayout></RoleRoute>} />
          {/* Not behind the switch: payments already sent must still be answerable if the member side is turned off. */}
          <Route path="/renewals" element={<RoleRoute allow={['branch-manager', 'tenant-admin']}><AppLayout><RenewalRequests /></AppLayout></RoleRoute>} />

          <Route path="/member-app-qr" element={<RoleRoute allow={['branch-manager', 'tenant-admin']}><AppLayout><MemberAppQr /></AppLayout></RoleRoute>} />
          <Route path="/ratings" element={<RoleRoute allow={['branch-manager', 'tenant-admin']}><AppLayout><FeatureRoute feature="features:ratings"><Ratings /></FeatureRoute></AppLayout></RoleRoute>} />
          <Route path="/scan" element={<RoleRoute allow={['tenant-admin', 'branch-manager']}><AppLayout><FeatureRoute feature="features:qrCheckIn"><ScanPass /></FeatureRoute></AppLayout></RoleRoute>} />
          <Route path="/billing" element={<RoleRoute allow={['tenant-admin']}><AppLayout><Billing /></AppLayout></RoleRoute>} />
          <Route path="/billing-orders" element={<RoleRoute allow={['super-admin', 'platform-admin']}><AppLayout><PaymentsToConfirm /></AppLayout></RoleRoute>} />
          <Route path="/expenses" element={<RoleRoute allow={['tenant-admin', 'branch-manager']}><AppLayout><FeatureRoute feature="pages:expenses"><Expenses /></FeatureRoute></AppLayout></RoleRoute>} />
          <Route path="/payroll" element={<RoleRoute allow={['tenant-admin']}><AppLayout><FeatureRoute feature="pages:expenses"><Payroll /></FeatureRoute></AppLayout></RoleRoute>} />
          <Route path="/whatsapp" element={<RoleRoute allow={['tenant-admin', 'branch-manager']}><AppLayout><FeatureRoute feature="features:whatsappBulk"><WhatsApp /></FeatureRoute></AppLayout></RoleRoute>} />
          <Route path="/announcements" element={<RoleRoute allow={['tenant-admin', 'branch-manager']}><AppLayout><FeatureRoute feature="features:announcements"><Announcements /></FeatureRoute></AppLayout></RoleRoute>} />
          <Route path="/my-members" element={<RoleRoute allow={['trainer']}><AppLayout><MyMembers /></AppLayout></RoleRoute>} />

          {/* A mistyped or outdated address goes home (or to the login page when signed out), not to a blank screen. */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
