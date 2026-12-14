import { Platform } from 'react-native';
import Constants from 'expo-constants';

// Where the FitzyClub API lives. Set EXPO_PUBLIC_API_URL for a real device or a deployed
// server. Otherwise: the Android emulator reaches the host machine at 10.0.2.2, a phone
// running Expo Go is pointed at the dev machine's LAN address (taken from the Metro host),
// and the iOS simulator / web use localhost.
const resolveBaseUrl = (): string => {
  if (process.env.EXPO_PUBLIC_API_URL) return process.env.EXPO_PUBLIC_API_URL.replace(/\/$/, '');
  if (Platform.OS === 'web') return 'http://localhost:5000';
  const metroHost = Constants.expoConfig?.hostUri?.split(':')[0];
  if (metroHost && metroHost !== 'localhost' && metroHost !== '127.0.0.1') return `http://${metroHost}:5000`;
  return Platform.OS === 'android' ? 'http://10.0.2.2:5000' : 'http://localhost:5000';
};

export const BASE_URL = resolveBaseUrl();

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

let token: string | null = null;
let onUnauthorized: () => void = () => {};
export const setToken = (t: string | null) => { token = t; };
export const hasToken = () => token !== null;
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };
export const authHeaders = (): Record<string, string> => (token ? { Authorization: `Bearer ${token}` } : {});

// The access token lasts minutes. When it runs out the server answers TOKEN_EXPIRED; the signed-in
// provider (lib/auth.tsx) registers how to renew it, and the failed request is then repeated once.
// It resolves true when renewed, false when the refresh token was refused, and throws when the
// server could not be reached (being offline is not the end of a session).
let refresher: (() => Promise<boolean>) | null = null;
export const setRefresher = (fn: (() => Promise<boolean>) | null) => { refresher = fn; };
/** Renews the access token now (used when something outside `api`, like an image, was refused). */
export const refreshNow = async (): Promise<boolean> => (refresher ? refresher().catch(() => false) : false);

// Calls where a 401 is an answer to the call itself, not a sign the session is over.
const AUTH_PATHS = new Set(['/member-auth/login', '/auth/login', '/member-auth/refresh', '/auth/refresh', '/member-auth/logout', '/auth/logout']);

async function request<T>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}/api${path}`, {
      method,
      // X-Client: native asks the server to return the refresh token in the response body (this
      // app cannot use the cookie a browser would get) instead of setting a cookie.
      headers: { 'Content-Type': 'application/json', 'X-Client': 'native', ...authHeaders() },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Cannot reach the gym server. Check your internet connection.', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && data?.code === 'TOKEN_EXPIRED' && refresher && !retried && !AUTH_PATHS.has(path)) {
      let renewed = false;
      try { renewed = await refresher(); } catch { throw new ApiError('Cannot reach the gym server. Check your internet connection.', 0); }
      if (renewed) return request<T>(method, path, body, true);
    }
    // A revoked or unrenewable session on any call except the sign-in calls ends the session.
    if (res.status === 401 && !AUTH_PATHS.has(path)) onUnauthorized();
    throw new ApiError(data?.message || `Request failed (${res.status})`, res.status);
  }
  return data as T;
}

export const api = {
  get: <T,>(path: string) => request<T>('GET', path),
  post: <T,>(path: string, body?: unknown) => request<T>('POST', path, body),
  put: <T,>(path: string, body?: unknown) => request<T>('PUT', path, body),
  delete: <T,>(path: string, body?: unknown) => request<T>('DELETE', path, body),
};

// ---------- types (mirror backend/controllers/memberAppController.js) ----------

export type NoticeItem = { id: string; kind: 'news' | 'offer' | 'notice' | 'reminder'; title: string; body: string; link: string | null; at: string; read: boolean; auto: boolean };
export type NoticesResponse = { items: NoticeItem[]; unread: number };

export type Profile = {
  _id: string;
  memberCode: string;
  name: string;
  email?: string;
  phone: string;
  hasPhoto: boolean;
  dob?: string | null;
  gender?: 'male' | 'female' | 'other' | 'prefer_not_say';
  weightKg: number | null;
  heightCm: number | null;
  healthNotes: string;
  fitnessGoal: 'lose_fat' | 'build_muscle' | 'stay_fit' | 'improve_endurance' | null;
  experienceLevel: 'beginner' | 'intermediate' | 'advanced' | null;
  dietPreference: 'veg' | 'eggetarian' | 'non_veg' | 'vegan' | null;
  emergencyContact: { name?: string; phone?: string };
  whatsappMarketingOptIn?: boolean;
  membershipStatus: 'active' | 'expired' | 'frozen' | 'cancelled';
  membershipStart?: string;
  membershipEnd?: string;
};

export type Summary = {
  membershipStatus: Profile['membershipStatus'];
  membershipEnd?: string;
  attendanceThisMonth: number;
};

export type Equipment = { _id: string; name: string; category?: string; status: string };
export type Trainer = { _id: string; name: string; specialization?: string };

export type WorkoutPlan = {
  title: string; summary: string; daysPerWeek: number; disclaimer: string; notes: string[];
  days: { day: string; focus: string; exercises: { name: string; sets: number; reps: string; restSec: number; equipment: string; notes: string; videoUrl?: string }[] }[];
};
export type DietPlan = {
  title: string; summary: string; caloriesTarget: number; proteinG: number; disclaimer: string; tips: string[];
  meals: { name: string; items: string[]; calories: number }[];
};
export type StoredPlan<T> = {
  _id?: string; source: 'ai' | 'rules' | 'staff'; content: T; createdAt: string;
  createdByName?: string; // set on plans written by a trainer or branch manager
} | null;

// Plans the member wrote or saved from a code (GET /member-app/my-plans).
export type OwnPlan = {
  _id: string; type: 'workout' | 'diet'; source: 'member' | 'shared'; content: WorkoutPlan & DietPlan; sharedByName: string | null;
  share: { code: string; expiresAt: string } | null;
};
export type SharedPreview = { type: 'workout' | 'diet'; content: WorkoutPlan & DietPlan; sharedByName: string; mine: boolean };

// GET /member-app/busy
export type BusyLevel = 'quiet' | 'moderate' | 'busy';
export type BusyTimes = {
  branchName: string; weeks: number; today: number; hour: number; enoughData: boolean; quietest: number[];
  now: { level: BusyLevel | null; genderSplit: { femalePct: number; malePct: number } | null };
  days: { weekday: number; hours: { hour: number; level: number; label: BusyLevel }[] }[];
};

// GET /member-app/renewal, and the staff list at /renewal-requests
export type RenewalStatus = 'awaiting_confirmation' | 'confirmed' | 'rejected' | 'cancelled';
export type RenewalOptions = {
  membership: { end: string | null; status: string; planId: string | null };
  account: { upiId: string; payeeName: string } | null;
  plans: { _id: string; name: string; price: number; current: boolean; newEnd: string; upiLink: string | null }[];
  request: { _id: string; planName: string; amount: number; utr: string; status: RenewalStatus; reason: string; createdAt: string } | null;
};
export type RenewalRow = {
  _id: string; status: RenewalStatus; planName: string; amount: number; utr: string; upiId: string; createdAt: string; decidedByName: string; reason: string;
  member: { _id: string; name: string; memberCode: string; phone?: string; membershipEnd: string | null } | null;
};

// Sending one plan to many members
export type BodyType = 'lean' | 'athletic' | 'heavy';
export type PlanAudience = { maxRecipients: number; members: { _id: string; name: string; memberCode: string; bodyType?: BodyType }[] };

// GET /dashboard/revenue
export type Revenue = {
  view: 'day' | 'week' | 'month'; date: string; today: string; from: string; to: string; total: number; count: number; changePct: number | null;
  days: { date: string; amount: number; count: number; future: boolean }[];
  payments?: { _id: string; amount: number; method: string; paidAt: string; member: { name: string } | null }[];
};

// ---------- schedule ----------

export type PtSession = {
  _id: string;
  status: 'scheduled' | 'completed' | 'no-show' | 'cancelled';
  startAt: string;
  endAt: string;
  focus?: string;
  notes?: string;
  memberId: { _id: string; name: string; memberCode: string; phone?: string } | null;
  trainerId?: { _id: string; name: string } | null;
};

export type ClassSessionRow = {
  _id: string;
  status: 'scheduled' | 'completed' | 'cancelled';
  startAt: string;
  endAt: string;
  capacity: number | null;
  bookedCount: number;
  waitlistedCount: number;
  classTypeId: { _id: string; name: string; durationMinutes: number; defaultCapacity: number } | null;
};

export type ClassType = { _id: string; name: string; durationMinutes: number; defaultCapacity: number };

export type RosterBooking = {
  _id: string;
  status: 'booked' | 'waitlisted' | 'cancelled' | 'attended' | 'no-show';
  memberId: { _id: string; name: string; memberCode: string } | null;
};

export type TrainerMember = { _id: string; name: string; memberCode: string; membershipStatus: string; phone?: string };

export type MySessions = {
  training: { _id: string; status: PtSession['status']; startAt: string; endAt: string; focus: string; notes: string; trainerName: string | null }[];
  classes: { _id: string; status: 'booked' | 'waitlisted'; name: string; trainerName: string | null; startAt: string; endAt: string }[];
};

// ---------- manager (branch manager / tenant admin) ----------

export type MemberRow = {
  _id: string;
  memberCode: string;
  name: string;
  phone: string;
  email?: string;
  gender?: string;
  dob?: string;
  branchId: string;
  membershipPlanId?: string;
  membershipStart?: string;
  membershipEnd?: string;
  membershipStatus: 'active' | 'expired' | 'frozen' | 'cancelled';
  assignedTrainerId?: string | null;
  isActive: boolean;
  emergencyContact?: { name?: string; phone?: string };
  /** Sent once, only in the response to adding a member: their sign-in details for the welcome card. */
  appAccess?: { memberCode: string; email: string | null; password: string };
};

export type ExpiryRow = Pick<MemberRow, '_id' | 'name' | 'phone' | 'memberCode' | 'membershipEnd' | 'membershipPlanId' | 'branchId'>;

// GET /dashboard/branches: headline numbers per branch (owner).
export type BranchNumbers = { perBranch: NonNullable<ManagerSummary['perBranch']> };
export type ManagerSummary = {
  // branch manager
  activeMembers: number;
  todaysCheckins?: number;
  expiringSoon?: number;
  maintenanceDue?: number;
  // tenant admin
  expiringSoonCount?: number;
  branchCount?: number;
  perBranch?: { branchId: string; branchName: string; activeMembers: number; totalMembers: number; equipmentCount: number; trainerCount: number }[];
  membersByMonth?: { month: string; count: number }[];
  collectionsByMonth?: { month: string; amount: number }[];
  attendanceTrend?: { _id: string; count: number }[];
  // both
  revenueThisMonth: number;
  expiredCount?: number;
  expiredMembers: ExpiryRow[];
  expiringSoonMembers: ExpiryRow[];
};

// What GET /dashboard/overview returns (backend/controllers/dashboardOverviewController.js): every number on the manager's home screen.
export type OverviewKpi = { value: number; previous?: number; changePct: number | null; series: { date: string; count: number }[] };
export type Overview = {
  date: string;
  isToday: boolean;
  branch: { id: string; name: string } | null;
  modules: { attendance: boolean; classes: boolean; equipment: boolean; payments: boolean; personalTraining: boolean };
  kpis: {
    checkins: OverviewKpi;
    inside: { value: number | null; windowHours: number };
    newMembers: OverviewKpi;
    pendingPayments: { amount: number; count: number; overdueCount: number; overdueAmount: number; overdueAfterDays: number };
    expiring: { count: number; windowDays: number };
    activeMembers: number;
  };
  attendance: { today: { hour: number; count: number }[]; week: { date: string; count: number }[]; month: { date: string; count: number }[]; peak: { hour: number; count: number } | null };
  classes: { id: string; name: string; startAt: string; endAt: string; room: string; trainer: string; booked: number; capacity: number | null; status: 'in-progress' | 'upcoming' | 'completed' | 'cancelled' }[];
  feed: { id: string; memberId: string; name: string; hasPhoto: boolean; checkInAt: string; checkOutAt: string | null; method: string; badge: 'member' | 'expiring' | 'expired' | 'frozen' }[];
  alerts: { expiredThisMonth: number; renewalsDue: number; pendingOverdue: number; pendingOverdueAmount: number; maintenanceDue: number; renewalsToConfirm?: number };
  performance: { branchId: string; name: string; engagementPct: number; deltaPct: number; activeMembers: number }[];
  trainers: { id: string; name: string; specialization: string; sessionsToday: number; status: 'available' | 'in-session' | null; busyUntil: string | null; nextAt: string | null }[];
};

export type PlanRow = { _id: string; name: string; durationUnit: 'monthly' | 'quarterly' | 'half_yearly' | 'yearly' | 'custom'; durationCount?: number; durationPeriod?: 'days' | 'weeks' | 'months'; price: number; description?: string; branchIds?: string[]; isActive: boolean };

export type PaymentRow = {
  _id: string;
  invoiceNumber: string;
  amount: number;
  method?: 'cash' | 'card' | 'upi' | 'netbanking' | 'other';
  status: 'pending' | 'paid' | 'failed' | 'refunded';
  paidAt?: string;
  createdAt: string;
  memberId: { _id: string; name: string; memberCode: string; phone?: string } | null;
  membershipPlanId?: { _id: string; name: string } | null;
};

export type StaffRow = { _id: string; name: string; email: string; phone: string; role: string; specialization?: string; branchId?: string; isActive: boolean; salary?: number | null };

export type EquipmentRow = { _id: string; name: string; category?: string; status: 'operational' | 'under_maintenance' | 'retired'; branchId: string; lastServicedAt?: string; nextServiceDue?: string; notes?: string };

export type AttendanceRow = { _id: string; memberId: { _id: string; name: string; memberCode: string } | null; checkInAt: string; checkOutAt?: string | null; method: string };

export type ReportSummary = {
  planMix: { planId: string; planName: string; activeMembers: number; monthlyValue: number }[];
  attendanceTrend: { date: string; count: number }[];
  equipmentByStatus: { status: string; count: number }[];
  equipmentOverdue: { _id: string; name: string; category?: string; branchId: string; nextServiceDue: string }[];
};

export type TrainerReportRow = { _id: string; name: string; email: string; branchName?: string; specialization?: string; assignedMemberCount: number; collections: number; salary: number | null };
// `upiId` / `upiPaymentLink` are the gym's default account; `branchAccounts` holds only the branches (that the caller
// can see) which collect into an account of their own. See backend/utils/paymentAccounts.js.
export type TenantSettings = { name: string; upiId?: string; upiPaymentLink?: string; branchAccounts?: Record<string, { upiId: string; upiPaymentLink?: string }> };
export type PaymentAccounts = {
  gymName: string;
  default: { upiId: string; upiPaymentLink: string };
  branches: { _id: string; name: string; upiId: string; upiPaymentLink: string; usesDefault: boolean }[];
};

// ---------- progress and ratings (mirror backend/controllers/memberProgressController.js, ratingController.js) ----------

export type ProgressEntry = { _id: string; date: string; weightKg?: number | null; heightCm?: number | null; bodyFatPct?: number | null; notes: string; source: 'member' | 'staff' };
export type Achievement = { key: string; group: string; title: string; text: string; earned: boolean; earnedAt: string | null; progress: { value: number; target: number } };
export type ProgressData = {
  goal: string | null;
  metrics: ProgressEntry[];
  summary: {
    startWeightKg: number | null; latestWeightKg: number | null; changeKg: number | null;
    startBodyFatPct: number | null; latestBodyFatPct: number | null; changeBodyFatPct: number | null;
    heightCm: number | null; bmi: number | null; entries: number;
  };
  stats: { totalVisits: number; visitsThisMonth: number; bestStreakWeeks: number; currentStreakWeeks: number };
  achievements: Achievement[];
};

export type MyRating = { stars: number; comment: string; updatedAt: string };
export type RatingsOverview = {
  minPublic: number;
  gym: { mine: MyRating | null; canRate: boolean; average: number | null; count: number | null };
  trainers: { _id: string; name: string; specialization: string; canRate: boolean; mine: MyRating | null }[];
};

export type RatingRow = { count: number; average: number | null; distribution: number[]; recent: { stars: number; comment: string; at: string }[] };
export type StaffRatings = {
  minPublic: number;
  gym: (RatingRow & { branchId: string; branchName: string })[];
  trainers: (RatingRow & { trainerId: string; name: string; specialization: string; branchId: string; branchName: string })[];
};

// ---- expenses, notices, member app address (owner and branch manager) ----
export type ExpenseRow = {
  _id: string;
  category: string;
  amount: number;
  date: string;
  branchId: string | null;
  paidTo?: string;
  method: string;
  note?: string;
  voided?: boolean;
  voidReason?: string;
  payrollKey?: string;
  hasReceipt?: boolean;
};
export type ExpenseSummary = {
  totalExpenses: number;
  collected: number;
  net: number | null;
  partial: boolean;
  byCategory: { category: string; total: number }[];
};
export type NoticeRow = {
  _id: string;
  title: string;
  body: string;
  kind: 'news' | 'offer' | 'notice';
  stage: 'live' | 'scheduled' | 'ended' | 'withdrawn';
  audience: { type: 'everyone' | 'active' | 'expiring' | 'expired' | 'plan'; days?: number; planId?: string };
  branchIds: string[];
  startsAt: string;
  expiresAt?: string | null;
  link?: string;
  readCount: number;
  reach: number;
  canManage: boolean;
  createdByName?: string;
};
export type MemberAppLink = { url: string; source: 'gym' | 'platform' | 'automatic'; gymName: string; custom: string; platform: string; automatic: string };
