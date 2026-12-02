import { Suspense, lazy, useState } from 'react';
import { BrowserRouter, Navigate, Routes, Route } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import RoleRoute from './components/RoleRoute';
import FeatureRoute from './components/FeatureRoute';
import Sidebar from './components/Sidebar';
import TrialBanner from './components/TrialBanner';
import TopBar from './components/TopBar';
import Signup from './pages/Signup';
// The member app is its own section; staff never download it and members never need the staff pages.
const MemberApp = lazy(() => import('./member/MemberApp'));
import VerifyEmail from './pages/VerifyEmail';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import PlatformSettings from './pages/platform/PlatformSettings';
import Packages from './pages/platform/Packages';

import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import PlatformAdmins from './pages/platform/PlatformAdmins';
import Tenants from './pages/platform/Tenants';
import Workspace from './pages/platform/Workspace';
import PlatformDashboard from './pages/platform/PlatformDashboard';
import AuditLogs from './pages/platform/AuditLogs';
import Branches from './pages/tenant/Branches';
import MembershipPlans from './pages/tenant/MembershipPlans';
import TrainerReport from './pages/tenant/TrainerReport';
import Reports from './pages/tenant/Reports';
import PaymentSettings from './pages/tenant/PaymentSettings';
import Branding from './pages/tenant/Branding';
import Members from './pages/branch/Members';
import Trainers from './pages/branch/Trainers';
import Equipment from './pages/branch/Equipment';
import Attendance from './pages/branch/Attendance';
import Payments from './pages/branch/Payments';
import MyMembers from './pages/trainer/MyMembers';
import MemberAppQr from './pages/branch/MemberAppQr';
import Ratings from './pages/branch/Ratings';
import Expenses from './pages/tenant/Expenses';
import Payroll from './pages/tenant/Payroll';
import Announcements from './pages/branch/Announcements';
import WhatsApp from './pages/branch/WhatsApp';
import Billing from './pages/tenant/Billing';
import RenewalRequests from './pages/branch/RenewalRequests';
import ScanPass from './pages/branch/ScanPass';
import PaymentsToConfirm from './pages/platform/PaymentsToConfirm';

function AppLayout({ children }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <div className="md:flex min-h-screen bg-gray-50 dark:bg-gray-900">
      <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar onMenu={() => setSidebarOpen(true)} />
        <TrialBanner />
        <main className="flex-1 min-w-0">{children}</main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/member/*" element={<Suspense fallback={<div className="p-8 text-center text-sm text-gray-500 dark:text-gray-400">Loading...</div>}><MemberApp /></Suspense>} />
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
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
