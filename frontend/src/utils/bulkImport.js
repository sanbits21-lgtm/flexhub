import * as XLSX from 'xlsx';
import { cellToFieldValue, dateOnly, detectType } from './memberFields.js';
import { findPlan, guessDuration, resolvePlan } from './planMapping.js';

// Matching a file's plan names to the gym's plans lives in planMapping.js (pure, tested).
export { findPlan, guessDuration };

// The built-in member fields a file column can map to. Order matters for auto-matching: the more
// specific "emergency ..." fields come before the generic Name/Phone so a header like
// "Emergency Phone" is not swallowed by the plain Phone field.
export const BUILTIN_FIELDS = [
  { key: 'emergencyContactName', label: 'Emergency contact name', aliases: ['emergency contact', 'emergency contact name', 'emergency name', 'guardian', 'guardian name'] },
  { key: 'emergencyContactPhone', label: 'Emergency contact phone', aliases: ['emergency phone', 'emergency contact phone', 'emergency number', 'emergency contact number', 'guardian phone'] },
  { key: 'name', label: 'Name', required: true, aliases: ['name', 'full name', 'member name', 'customer name'] },
  { key: 'phone', label: 'Phone', required: true, aliases: ['phone', 'phone number', 'mobile', 'mobile number', 'contact', 'contact number'] },
  { key: 'email', label: 'Email', aliases: ['email', 'email address', 'e-mail'] },
  { key: 'dob', label: 'Date of Birth', aliases: ['dob', 'date of birth', 'birthday', 'birth date'] },
  { key: 'gender', label: 'Gender', aliases: ['gender', 'sex'] },
  // Before the plan field: a header like "Plan Expiry" must not be taken for the plan's name.
  { key: 'membershipEnd', label: 'Expiry Date', aliases: ['expiry date', 'expiry', 'expiration date', 'expires', 'expires on', 'end date', 'membership end', 'plan end', 'valid till', 'valid until', 'valid upto'] },
  { key: 'membershipPlanName', label: 'Membership Plan', aliases: ['plan', 'membership plan', 'package', 'plan name'] },
  { key: 'membershipStart', label: 'Start Date', aliases: ['start date', 'membership start', 'join date', 'joining date', 'start'] },
];
export const REQUIRED_FIELDS = BUILTIN_FIELDS.filter((f) => f.required);
export const MAX_ROWS = 1000; // the API's own limit per upload

export const CUSTOM_PREFIX = 'cf:';
export const customTarget = (key) => `${CUSTOM_PREFIX}${key}`;
export const customKeyOf = (target) => (target && target.startsWith(CUSTOM_PREFIX) ? target.slice(CUSTOM_PREFIX.length) : null);

const norm = (v) => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const isBlank = (v) => v === undefined || v === null || String(v).trim() === '';

/** One target per file column ('' = not imported), guessed from the header names. */
export const autoMapTargets = (headers, customFields = []) => {
  const names = headers.map(norm);
  const targets = headers.map(() => '');
  const claimed = new Set();
  const claim = (i, target) => { targets[i] = target; claimed.add(i); };
  // exact names first, so "Phone" always wins over a looser match for another field
  BUILTIN_FIELDS.forEach((f) => {
    const i = names.findIndex((h, idx) => !claimed.has(idx) && f.aliases.includes(h));
    if (i !== -1) claim(i, f.key);
  });
  customFields.forEach((f) => {
    const i = names.findIndex((h, idx) => !claimed.has(idx) && (h === norm(f.label) || h === f.key));
    if (i !== -1) claim(i, customTarget(f.key));
  });
  // then headers that merely contain a known name ("Mobile No.", "Member's Full Name")
  BUILTIN_FIELDS.forEach((f) => {
    if (targets.includes(f.key)) return;
    const i = names.findIndex((h, idx) => !claimed.has(idx) && h && f.aliases.some((a) => h.includes(a)));
    if (i !== -1) claim(i, f.key);
  });
  return targets;
};

const GENDER_MAP = {
  m: 'male', male: 'male', f: 'female', female: 'female', other: 'other', o: 'other',
  'prefer not to say': 'prefer_not_say', prefer_not_say: 'prefer_not_say',
};

const realDay = (y, m, d) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};
const isoDay = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/**
 * A spreadsheet date as YYYY-MM-DD, or undefined when it cannot be read. Typed dates are read DAY first
 * (05/06/2026 is 5 June, as in India), never month first, and an impossible day (31/02, 13th month) is refused
 * instead of being guessed. Real Excel date cells arrive as Date objects and are exact.
 */
export const normalizeDate = (value) => {
  if (value === undefined || value === null || value === '') return undefined;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : dateOnly(value);
  const text = String(value).trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (m) return realDay(+m[1], +m[2], +m[3]) ? isoDay(+m[1], +m[2], +m[3]) : undefined;
  m = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2}|\d{4})$/.exec(text);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return realDay(y, +m[2], +m[1]) ? isoDay(y, +m[2], +m[1]) : undefined;
  }
  // "5 Jan 2026", "January 5, 2026": only text that names its month, so a stray number is never taken for a date
  if (/[a-z]{3}/i.test(text)) {
    const d = new Date(text);
    if (!Number.isNaN(d.getTime())) return dateOnly(d);
  }
  return undefined;
};

/** A date cell that has something in it which could not be read as a date. */
export const badDate = (raw, parsed) => !isBlank(raw) && parsed === undefined;

/**
 * One file row as the API wants it. `planName` stays alongside so the screen can tell which rows
 * name a plan that does not exist; `toPayload` strips it before sending.
 */
export const buildRow = (rawRow, targets, { plans, batchPlanId, fields, planMap }) => {
  const cell = {};
  const custom = {};
  targets.forEach((target, i) => {
    if (!target) return;
    const key = customKeyOf(target);
    if (key) {
      const def = fields.find((f) => f.key === key);
      const value = def ? cellToFieldValue(def, rawRow[i]) : undefined;
      if (value !== undefined) custom[key] = value;
    } else {
      cell[target] = rawRow[i];
    }
  });
  const text = (v) => (isBlank(v) ? undefined : String(v).trim());
  const planName = text(cell.membershipPlanName);
  // The plan the importer chose for this name (or an exact name match). A row with no plan in the file takes the batch plan.
  const plan = resolvePlan({ planName, planMap, plans, batchPlanId });
  const emergencyName = text(cell.emergencyContactName);
  const emergencyPhone = text(cell.emergencyContactPhone);
  return {
    name: text(cell.name) || '',
    phone: text(cell.phone) || '',
    email: text(cell.email),
    dob: normalizeDate(cell.dob),
    gender: isBlank(cell.gender) ? undefined : GENDER_MAP[norm(cell.gender)],
    membershipPlanId: plan?._id,
    membershipStart: normalizeDate(cell.membershipStart),
    membershipEnd: normalizeDate(cell.membershipEnd),
    // Which date cells could not be read: the row is held back and says so, never imported with a guessed date.
    dateProblem: [
      badDate(cell.membershipStart, normalizeDate(cell.membershipStart)) && 'Start Date',
      badDate(cell.membershipEnd, normalizeDate(cell.membershipEnd)) && 'Expiry Date',
    ].filter(Boolean).join(', ') || undefined,
    emergencyContact: emergencyName || emergencyPhone ? { name: emergencyName, phone: emergencyPhone } : undefined,
    customFields: Object.keys(custom).length ? custom : undefined,
    planName,
  };
};

export const toPayload = ({ planName, ...row }) => row; // dateProblem goes along: the server refuses that row and says why

/** Digits only, last 10 when longer: "+91 98765 43210" and "9876543210" are one number. */
export const phoneKey = (phone) => {
  const digits = String(phone ?? '').replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
};

/** Row index -> index of the earlier row with the same phone. */
export const repeatedInFile = (rows) => {
  const first = new Map();
  const repeats = new Map();
  rows.forEach((r, i) => {
    const k = phoneKey(r.phone);
    if (!k) return;
    if (first.has(k)) repeats.set(i, first.get(k));
    else first.set(k, i);
  });
  return repeats;
};

/** How a spreadsheet cell reads on screen. */
export const showCell = (v) => {
  if (isBlank(v)) return '';
  if (v instanceof Date) return dateOnly(v);
  return String(v);
};

export const sampleValues = (rawRows, col, n = 3) => {
  const out = [];
  for (const r of rawRows) {
    if (!isBlank(r[col])) out.push(r[col]);
    if (out.length === n) break;
  }
  return out;
};

export const suggestType = (rawRows, col) => detectType(sampleValues(rawRows, col, 50));

/**
 * The starter sheet's header and example rows: every built-in column, then the gym's own extra fields. Start and expiry dates are
 * worked out from `today`, so uploading the sample as it is never trips over a date that has since passed.
 */
export const sampleSheetData = ({ plans, fields, today = new Date() }) => {
  const planNames = plans.length ? plans.slice(0, 3).map((p) => p.name) : ['Monthly', 'Quarterly', 'Yearly'];
  const sampleFor = (f, i) => (f.type === 'number' ? 10 + i : f.type === 'date' ? '2026-01-15' : `${f.label} sample`);
  const inDays = (n) => new Date(today.getTime() + n * 86400000).toISOString().slice(0, 10);
  const header = ['Name', 'Phone', 'Email', 'Date of Birth', 'Gender', 'Membership Plan', 'Start Date', 'Expiry Date', 'Emergency contact name', 'Emergency contact phone', ...fields.map((f) => f.label)];
  // name, phone, email, born, gender, start, expiry, emergency name, emergency phone. Blank cells show what is optional.
  const people = [
    ['Arjun Mehta', '9876500001', 'arjun@example.com', '1994-03-12', 'Male', '', '', 'Neha Mehta', '9876500011'],
    ['Priya Nair', '9876500002', 'priya@example.com', '1998-07-25', 'Female', inDays(-30), inDays(60), 'Anil Nair', '9876500012'],
    ['Rahul Verma', '9876500003', '', '1990-01-05', 'Male', inDays(-10), '', '', ''],
  ];
  const rows = people.map(([name, phone, email, born, gender, start, end, eName, ePhone], i) => [name, phone, email, born, gender, planNames[i % planNames.length], start, end, eName, ePhone, ...fields.map((f) => sampleFor(f, i))]);
  return { header, rows };
};

export const downloadSampleSheet = ({ plans, fields }) => {
  const { header, rows } = sampleSheetData({ plans, fields });
  const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
  ws['!cols'] = header.map((h) => ({ wch: Math.max(14, h.length + 2) }));
  // phone numbers as text so a leading 0 survives
  const phoneCols = [header.indexOf('Phone'), header.indexOf('Emergency contact phone')];
  rows.forEach((_, r) => phoneCols.forEach((col) => { const c = ws[XLSX.utils.encode_cell({ r: r + 1, c: col })]; if (c) { c.t = 's'; c.z = '@'; } }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Members');
  XLSX.writeFile(wb, 'members-bulk-upload-sample.xlsx');
};
