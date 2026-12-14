import { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import Modal from './Modal';
import { membersAPI, membershipPlansAPI, tenantSettingsAPI } from '../services/api';
import { FIELD_TYPE_LABEL } from '../utils/memberFields';
import { planLengthLabel } from '../utils/planDuration';
import {
  BUILTIN_FIELDS, REQUIRED_FIELDS, MAX_ROWS, autoMapTargets, buildRow, customKeyOf, customTarget, downloadSampleSheet,
  guessDuration, repeatedInFile, sampleValues, showCell, suggestType, toPayload,
} from '../utils/bulkImport';
import { findTables, headerKey } from '../utils/sheetTables';
import {
  NO_PLAN, defaultPlanMap, listFilePlans, paymentSummary, plansForBranch, suggestPlan, undecidedPlans,
} from '../utils/planMapping';

const inputClass = 'border rounded px-2 py-1 dark:bg-gray-900 dark:border-gray-600 dark:text-gray-100';
const primaryBtn = 'bg-accent-strong text-white rounded px-4 py-2 dark:bg-accent dark:text-accent-ink dark:font-semibold dark:hover:bg-accent-hover disabled:opacity-50';
const ghostBtn = 'border rounded px-4 py-2 dark:border-gray-600 dark:text-gray-100';
const DURATIONS = [['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['half_yearly', 'Half-yearly'], ['yearly', 'Yearly']];
const NEW_FIELD = '__new__';
const NEW_PLAN = '__newplan__';
const NEW_BATCH = '__newbatch__';
const DURATION_LABEL = Object.fromEntries(DURATIONS);
const rupees = (n) => `\u20B9${Number(n).toLocaleString('en-IN')}`;
const errorMessage = (err) => err?.response?.data?.message || err?.message || 'Something went wrong. Please try again.';

// A cell starting with = + - @ (or a tab/CR) would run as a formula when the file is opened in
// Excel or Sheets; a leading apostrophe makes it plain text. Phone numbers may legitimately start with +.
const safeCell = (v) => { const s = String(v); return /^[=+\-@\t\r]/.test(s) && !/^\+?[0-9][0-9\s\-()]*$/.test(s) ? `'${s}` : s; };
const toCsv = (rows) => {
  const header = 'row,name,phone,email,error\n';
  const body = rows.map((r) => [r.row + 1, r.name || '', r.phone || '', r.email || '', r.error].map((v) => `"${safeCell(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  return header + body;
};

// fixedBranchId: a branch-manager has one branch, so the selector is skipped and the batch is
// locked to it. canCreate: only the gym owner may add plans and fields, so for anyone else the
// "create" options are replaced by a note to ask the owner.
export default function BulkUploadMembersModal({
  open, onClose, branches, plans, onImported, fixedBranchId,
  memberFields = [], onFieldsChanged = () => {}, onPlanCreated = () => {}, canCreate = false,
}) {
  const [step, setStep] = useState('upload'); // upload -> tables (only when the file holds several) -> map -> result, once per table
  const [branchId, setBranchId] = useState(fixedBranchId || '');
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState([]);
  const [rawRows, setRawRows] = useState([]);
  const [targets, setTargets] = useState([]); // one per file column: '' | builtin key | 'cf:<key>'
  const [fieldDraft, setFieldDraft] = useState(null); // { col, label, type, busy, error }
  const [planDrafts, setPlanDrafts] = useState({}); // lower-cased plan name -> { durationUnit, price, busy, error }
  const [planChoices, setPlanChoices] = useState({}); // lower-cased file plan name -> plan id, NO_PLAN, or NEW_PLAN (creating one)
  const [batchPlanId, setBatchPlanId] = useState('');
  const [batchDraft, setBatchDraft] = useState(null); // a plan being created for everyone: { name, durationUnit, price, busy, error }
  const [existing, setExisting] = useState({ rows: new Map(), failed: false }); // row index -> name of the member who has that phone
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [existingMembers, setExistingMembers] = useState(false); // these people already paid their gym: record no new payments
  const [submitting, setSubmitting] = useState(false);
  const [importError, setImportError] = useState('');
  const [result, setResult] = useState(null);
  const [parseError, setParseError] = useState('');
  // A workbook can hold one table per branch (one tab each, stacked, or side by side). They are found up front, the owner says which
  // branch each is for, and they are then imported one at a time through the same screens, carrying the column choices along.
  const [tables, setTables] = useState([]); // found in the file: { id, label, headers, rows, branchId, skipped }
  const [included, setIncluded] = useState({}); // table id -> true/false
  const [tableBranch, setTableBranch] = useState({}); // table id -> branch id chosen for it
  const [queue, setQueue] = useState([]); // the tables being imported, each with its branchId
  const [qi, setQi] = useState(0); // which of them is on screen
  const [done, setDone] = useState([]); // finished ones: { label, branchName, result }

  const reset = () => {
    setStep('upload'); setFileName(''); setHeaders([]); setRawRows([]); setTargets([]); setFieldDraft(null);
    setPlanDrafts({}); setPlanChoices({}); setBatchPlanId(''); setBatchDraft(null); setExisting({ rows: new Map(), failed: false });
    setSkipDuplicates(true); setExistingMembers(false); setResult(null); setParseError(''); setImportError('');
    setTables([]); setIncluded({}); setTableBranch({}); setQueue([]); setQi(0); setDone([]);
  };
  const handleClose = () => {
    // Mapping columns and plans takes a while and nothing is saved yet: ask before throwing it away.
    if (step === 'map' && !window.confirm('Close without importing?\nYour column mapping will be lost and no members will be added.')) return;
    if (step === 'result' && qi < queue.length - 1 && !window.confirm(`${queue.length - 1 - qi} more table(s) in this file have not been imported yet.\nClose anyway?`)) return;
    reset(); setBranchId(fixedBranchId || ''); onClose();
  };

  const branchName = (id) => branches.find((b) => b._id === id)?.name || '';
  const headerWords = useMemo(() => BUILTIN_FIELDS.flatMap((f) => f.aliases), []);

  // Opens one table of the file in the column-matching screen. `carry` is the previous table's choices: when the next table has the
  // same columns they are reused, so a workbook of identical tabs is matched once.
  const openTable = (table, carry) => {
    const forBranch = plansForBranch(plans, table.branchId);
    const same = carry && carry.key === headerKey(table.headers);
    setBranchId(table.branchId);
    setFileName(table.label);
    setHeaders(table.headers);
    setRawRows(table.rows);
    setTargets(same ? carry.targets : autoMapTargets(table.headers, memberFields));
    // plan choices are plan ids: keep only the ones this branch offers
    const offered = new Set(forBranch.map((p) => p._id));
    setPlanChoices(same ? Object.fromEntries(Object.entries(carry.planChoices).filter(([, v]) => v === NO_PLAN || offered.has(v))) : {});
    setBatchPlanId(same && offered.has(carry.batchPlanId) ? carry.batchPlanId : '');
    setFieldDraft(null); setPlanDrafts({}); setBatchDraft(null); setExisting({ rows: new Map(), failed: false });
    setSkipDuplicates(true); setResult(null); setImportError('');
    setStep('map');
  };

  const startQueue = (list) => {
    setQueue(list); setQi(0); setDone([]);
    openTable(list[0], null);
  };

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError('');
    setFileName(file.name);
    try {
      const buf = await file.arrayBuffer();
      const workbook = XLSX.read(buf, { type: 'array', cellDates: true });
      const sheets = workbook.SheetNames
        .filter((name, i) => !workbook.Workbook?.Sheets?.[i]?.Hidden)
        .map((name) => ({ name, rows: XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: '' }) }));
      const found = findTables(sheets, { branches, headerWords });
      if (!found.length) throw new Error('Could not find a table of members. It needs a header row with column names like Name and Phone, and at least one row of data below it.');

      // a branch manager imports into their own branch only
      const branchOf = (t) => (fixedBranchId || t.branchId || '');
      const chosenBranch = Object.fromEntries(found.map((t) => [t.id, branchOf(t)]));
      const matchesFixed = (t) => !fixedBranchId || found.length === 1 || t.branchId === fixedBranchId;
      const included0 = Object.fromEntries(found.map((t) => [t.id, !!chosenBranch[t.id] && matchesFixed(t)]));
      setTables(found); setTableBranch(chosenBranch); setIncluded(included0);
      // One table whose branch is already known has nothing to ask: go straight to matching columns.
      if (found.length === 1 && chosenBranch[found[0].id]) startQueue([{ ...found[0], branchId: chosenBranch[found[0].id] }]);
      else setStep('tables');
    } catch (err) {
      setParseError(err.message || 'Could not read that file.');
    }
  };

  const pickBranchFor = (id, branch) => {
    setTableBranch((prev) => ({ ...prev, [id]: branch }));
    setIncluded((prev) => ({ ...prev, [id]: !!branch }));
  };
  const chosenTables = tables.filter((t) => included[t.id]);
  const tablesReady = chosenTables.length > 0 && chosenTables.every((t) => tableBranch[t.id]);

  // Plans this branch may enrol into, and what the file's plan names are mapped to. An exact name match is
  // decided already; every other name waits for a choice (see utils/planMapping.js for why nothing is guessed).
  const branchPlans = useMemo(() => plansForBranch(plans, branchId), [plans, branchId]);
  const planCol = targets.indexOf('membershipPlanName');
  const filePlans = useMemo(() => listFilePlans(rawRows, planCol), [rawRows, planCol]);
  const planMap = useMemo(() => {
    const decided = { ...defaultPlanMap(filePlans, branchPlans) };
    Object.entries(planChoices).forEach(([key, v]) => { if (v && v !== NEW_PLAN) decided[key] = v; });
    return decided;
  }, [filePlans, branchPlans, planChoices]);
  const undecided = useMemo(() => undecidedPlans(filePlans, planMap), [filePlans, planMap]);

  const rows = useMemo(
    () => rawRows.map((r) => buildRow(r, targets, { plans: branchPlans, batchPlanId, fields: memberFields, planMap })),
    [rawRows, targets, branchPlans, batchPlanId, memberFields, planMap],
  );
  const missingRequired = REQUIRED_FIELDS.filter((f) => !targets.includes(f.key));
  const phoneMapped = targets.includes('phone');
  const repeats = useMemo(() => repeatedInFile(rows), [rows]);
  const incomplete = useMemo(() => rows.reduce((n, r) => n + (!r.name || !r.phone ? 1 : 0), 0), [rows]);
  const badDates = useMemo(() => rows.reduce((n, r) => n + (r.name && r.phone && r.dateProblem ? 1 : 0), 0), [rows]);

  // Which rows already belong to a member of this gym, asked of the server (debounced: the
  // mapping can change many times while someone is choosing columns).
  const phoneSignature = phoneMapped ? rows.map((r) => r.phone).join('|') : '';
  useEffect(() => {
    if (step !== 'map' || !phoneMapped || rows.length === 0 || rows.length > MAX_ROWS) {
      setExisting({ rows: new Map(), failed: false });
      return undefined;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      membersAPI.bulkCheck({ branchId, phones: rows.map((r) => r.phone) })
        .then((res) => { if (!cancelled) setExisting({ rows: new Map(res.data.existing.map((d) => [d.row, d.memberName])), failed: false }); })
        .catch(() => { if (!cancelled) setExisting({ rows: new Map(), failed: true }); });
    }, 400);
    return () => { cancelled = true; clearTimeout(t); };
  }, [step, phoneSignature]); // eslint-disable-line react-hooks/exhaustive-deps

  const duplicateRows = useMemo(() => {
    const flagged = new Map();
    existing.rows.forEach((name, i) => flagged.set(i, `already ${name}`));
    repeats.forEach((first, i) => { if (!flagged.has(i)) flagged.set(i, `same phone as row ${first + 1}`); });
    return flagged;
  }, [existing, repeats]);

  // ----- columns -----
  const setTarget = (col, value) => {
    if (value === NEW_FIELD) {
      setFieldDraft({ col, label: String(headers[col] || '').trim(), type: suggestType(rawRows, col), busy: false, error: '' });
      return;
    }
    if (fieldDraft?.col === col) setFieldDraft(null);
    setTargets((prev) => prev.map((t, i) => (i === col ? value : t)));
  };
  const usedElsewhere = (col, value) => targets.some((t, i) => i !== col && t === value);

  const createField = async () => {
    const draft = fieldDraft;
    if (!draft.label.trim()) { setFieldDraft({ ...draft, error: 'Give the field a name.' }); return; }
    setFieldDraft({ ...draft, busy: true, error: '' });
    try {
      const { data } = await tenantSettingsAPI.createMemberField({ label: draft.label.trim(), type: draft.type });
      onFieldsChanged([...memberFields, data]);
      setTargets((prev) => prev.map((t, i) => (i === draft.col ? customTarget(data.key) : t)));
      setFieldDraft(null);
    } catch (err) {
      setFieldDraft({ ...draft, busy: false, error: errorMessage(err) });
    }
  };

  // ----- plans -----
  const draftFor = (name) => planDrafts[name.toLowerCase()] || { durationUnit: guessDuration(name), price: '', busy: false, error: '' };
  const setDraft = (name, patch) => setPlanDrafts((prev) => ({ ...prev, [name.toLowerCase()]: { ...draftFor(name), ...patch } }));
  const createPlan = async (name) => {
    const d = draftFor(name);
    if (d.price === '' || Number(d.price) < 0 || Number.isNaN(Number(d.price))) { setDraft(name, { error: 'Enter the price.' }); return; }
    setDraft(name, { busy: true, error: '' });
    try {
      const { data } = await membershipPlansAPI.create({ name, durationUnit: d.durationUnit, price: Number(d.price) });
      onPlanCreated(data);
      setPlanChoices((prev) => ({ ...prev, [name.toLowerCase().trim().replace(/\s+/g, ' ')]: data._id }));
    } catch (err) {
      setDraft(name, { busy: false, error: errorMessage(err) });
    }
  };

  // A plan made here for every member without one of their own (the file has no plan column, or some rows leave it blank).
  const createBatchPlan = async () => {
    const d = batchDraft;
    if (!d.name.trim()) { setBatchDraft({ ...d, error: 'Give the plan a name.' }); return; }
    if (d.price === '' || Number(d.price) < 0 || Number.isNaN(Number(d.price))) { setBatchDraft({ ...d, error: 'Enter the price.' }); return; }
    setBatchDraft({ ...d, busy: true, error: '' });
    try {
      const { data } = await membershipPlansAPI.create({ name: d.name.trim(), durationUnit: d.durationUnit, price: Number(d.price) });
      onPlanCreated(data);
      setBatchPlanId(data._id);
      setBatchDraft(null);
    } catch (err) {
      setBatchDraft({ ...d, busy: false, error: errorMessage(err) });
    }
  };

  const tooMany = rows.length > MAX_ROWS;
  const planBlocked = undecided.length > 0 || filePlans.some((fp) => planChoices[fp.key] === NEW_PLAN && !planMap[fp.key]);
  const skipped = skipDuplicates ? duplicateRows.size : 0;
  const willImport = Math.max(0, rows.length - skipped - incomplete - badDates);
  const payments = useMemo(
    () => paymentSummary(rows, branchPlans, (r, i) => r.name && r.phone && !r.dateProblem && !(skipDuplicates && duplicateRows.has(i))),
    [rows, branchPlans, skipDuplicates, duplicateRows],
  );
  const canImport = !submitting && missingRequired.length === 0 && !tooMany && !planBlocked && !fieldDraft && !batchDraft && willImport > 0;

  const handleImport = async () => {
    setSubmitting(true);
    setImportError('');
    try {
      const { data } = await membersAPI.bulkCreate({ branchId, members: rows.map(toPayload), skipDuplicatePhones: skipDuplicates, recordPayments: !existingMembers });
      setResult(data);
      setDone((prev) => [...prev, { label: queue[qi]?.label || fileName, branchName: branchName(branchId), result: data }]);
      setStep('result');
      onImported();
    } catch (err) {
      setImportError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const hasNext = qi < queue.length - 1;
  const nextTable = () => {
    openTable(queue[qi + 1], { key: headerKey(headers), targets, planChoices, batchPlanId });
    setQi(qi + 1);
  };

  const downloadFailedCsv = () => {
    const failed = result.results.filter((r) => !r.success);
    const blob = new Blob([toCsv(failed)], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'failed-rows.csv'; a.click();
    URL.revokeObjectURL(url);
  };

  const targetLabel = (t) => {
    if (!t) return null;
    const key = customKeyOf(t);
    return key ? memberFields.find((f) => f.key === key)?.label : BUILTIN_FIELDS.find((f) => f.key === t)?.label;
  };
  const previewCols = headers.map((h, i) => i);
  const previewRows = rawRows.slice(0, 5);

  return (
    <Modal open={open} onClose={handleClose} title="Bulk Upload Members" wide={step === 'map' || step === 'tables'}>
      {step === 'upload' && (
        <div className="flex flex-col gap-3">
          <div>
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">CSV or Excel file (.csv, .xlsx, .xls)</label>
            <input type="file" accept=".csv,.xlsx,.xls" onChange={handleFile} className={`${inputClass} w-full`} />
          </div>
          {parseError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{parseError}</p>}
          <p className="text-xs text-gray-400 dark:text-gray-500">
            Export your Google Sheet as .xlsx (File → Download), then upload it here. An .xlsx keeps every tab, so a workbook with
            one table per branch is read whole: it finds each table, and you say which branch each one is for. (A .csv holds only one tab.)
            Then every column of your file is listed as it is, and you choose what each one becomes. {canCreate && 'Columns with no matching field can become new fields. '}
            Up to {MAX_ROWS} rows per upload.
          </p>
          <button type="button" onClick={() => downloadSampleSheet({ plans, fields: memberFields })} className="text-sm font-medium text-accent-strong hover:underline dark:font-normal dark:text-blue-400 self-start">
            Download a sample sheet
          </button>
          <div className="flex justify-end pt-2">
            <button type="button" onClick={handleClose} className={ghostBtn}>Cancel</button>
          </div>
        </div>
      )}

      {step === 'tables' && (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-gray-700 dark:text-gray-200">
            {tables.length === 1 ? 'Found one table in your file.' : `Found ${tables.length} tables in your file.`} Tick the ones to import and say which
            branch each one is for. {fixedBranchId ? 'You can only import into your own branch.' : 'They are imported one after another.'}
          </p>
          <ul className="divide-y divide-gray-200 dark:divide-gray-700 border border-gray-200 dark:border-gray-700 rounded">
            {tables.map((t) => (
              <li key={t.id} className="p-3 grid grid-cols-1 sm:grid-cols-[auto_1fr_14rem] gap-2 sm:items-center">
                <input type="checkbox" aria-label={`Import ${t.label}`} checked={!!included[t.id]} disabled={!tableBranch[t.id]}
                  onChange={(e) => setIncluded((prev) => ({ ...prev, [t.id]: e.target.checked }))} className="mt-1" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{t.label}</div>
                  <div className="text-xs text-gray-500 dark:text-gray-400 truncate">
                    {t.rows.length} row{t.rows.length === 1 ? '' : 's'} · {t.headers.filter(Boolean).join(', ')}
                    {t.skipped > 0 && ` · ${t.skipped} header/total line${t.skipped === 1 ? '' : 's'} ignored`}
                  </div>
                </div>
                {fixedBranchId ? (
                  <button type="button" onClick={() => pickBranchFor(t.id, included[t.id] ? '' : fixedBranchId)} className="text-sm text-left text-accent-strong hover:underline dark:text-blue-400">
                    {included[t.id] ? `Into ${branchName(fixedBranchId) || 'your branch'} (tap to leave out)` : 'Import this into my branch'}
                  </button>
                ) : (
                  <select aria-label={`Branch for ${t.label}`} value={tableBranch[t.id] || ''} onChange={(e) => pickBranchFor(t.id, e.target.value)} className={`${inputClass} w-full`}>
                    <option value="">Which branch?</option>
                    {branches.map((b) => <option key={b._id} value={b._id}>{b.name}</option>)}
                  </select>
                )}
              </li>
            ))}
          </ul>
          {chosenTables.some((t) => t.rows.length > MAX_ROWS) && <p role="alert" className="text-sm text-red-600 dark:text-red-400">A table has more than {MAX_ROWS} rows; the limit is {MAX_ROWS} per table. Split it first.</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" disabled={!tablesReady} onClick={() => startQueue(chosenTables.map((t) => ({ ...t, branchId: tableBranch[t.id] })))} className={primaryBtn}>
              Continue with {chosenTables.length} table{chosenTables.length === 1 ? '' : 's'}
            </button>
            <button type="button" onClick={reset} className={ghostBtn}>Back</button>
          </div>
        </div>
      )}

      {step === 'map' && (
        <div className="flex flex-col gap-5">
          {queue.length > 1 && (
            <p role="status" className="rounded bg-blue-50 dark:bg-blue-500/10 text-blue-800 dark:text-blue-300 text-sm px-3 py-2">
              Table {qi + 1} of {queue.length}: <span className="font-medium">{queue[qi]?.label}</span> into <span className="font-medium">{branchName(branchId)}</span>.
              {qi > 0 && ' Columns and plans are carried over from the previous table when they match; check them before importing.'}
            </p>
          )}
          <p className="text-sm text-gray-500 dark:text-gray-400">{fileName} — {rawRows.length} row(s), {headers.length} column(s){queue.length <= 1 && branchName(branchId) ? `, into ${branchName(branchId)}` : ''}.</p>

          {/* Column-first: the file's columns exactly as they are, each with a choice. */}
          <section aria-label="Match your columns">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-1">1. Match your columns</h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">Each column of your file is listed in order. Pick what it should become, or leave it out.</p>
            <ul className="divide-y divide-gray-200 dark:divide-gray-700 border border-gray-200 dark:border-gray-700 rounded">
              {headers.map((h, col) => {
                const samples = sampleValues(rawRows, col);
                const draft = fieldDraft?.col === col ? fieldDraft : null;
                const hasData = samples.length > 0;
                return (
                  <li key={col} className="p-3 space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-[1fr_15rem] gap-2 sm:items-center">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{String(h).trim() || `Column ${col + 1}`}</div>
                        <div className="text-xs text-gray-500 dark:text-gray-400 truncate">{hasData ? samples.map(showCell).join(' · ') : 'empty'}</div>
                      </div>
                      <select
                        aria-label={`What column ${String(h).trim() || col + 1} becomes`}
                        value={draft ? NEW_FIELD : targets[col]}
                        onChange={(e) => setTarget(col, e.target.value)}
                        className={`${inputClass} w-full`}
                      >
                        <option value="">— Don't import —</option>
                        <optgroup label="Member details">
                          {BUILTIN_FIELDS.map((f) => (
                            <option key={f.key} value={f.key} disabled={usedElsewhere(col, f.key)}>{f.label}{f.required ? ' *' : ''}</option>
                          ))}
                        </optgroup>
                        {memberFields.length > 0 && (
                          <optgroup label="Your own fields">
                            {memberFields.map((f) => (
                              <option key={f.key} value={customTarget(f.key)} disabled={usedElsewhere(col, customTarget(f.key))}>{f.label}</option>
                            ))}
                          </optgroup>
                        )}
                        {canCreate && <option value={NEW_FIELD}>+ Create new field…</option>}
                      </select>
                    </div>
                    {!targets[col] && !draft && hasData && !canCreate && (
                      <p className="text-xs text-gray-400 dark:text-gray-500">Not imported. Ask the gym owner to add a field if you need this column.</p>
                    )}
                    {draft && (
                      <div className="rounded border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 p-3 space-y-2">
                        <div className="text-xs font-medium text-gray-700 dark:text-gray-200">New field for every member</div>
                        <div className="grid grid-cols-1 sm:grid-cols-[1fr_9rem] gap-2">
                          <input aria-label="New field name" maxLength={40} value={draft.label} onChange={(e) => setFieldDraft({ ...draft, label: e.target.value })} placeholder="Field name" className={`${inputClass} w-full`} />
                          <select aria-label="New field type" value={draft.type} onChange={(e) => setFieldDraft({ ...draft, type: e.target.value })} className={`${inputClass} w-full`}>
                            {Object.entries(FIELD_TYPE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                          </select>
                        </div>
                        {draft.error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{draft.error}</p>}
                        <div className="flex gap-2">
                          <button type="button" onClick={createField} disabled={draft.busy} className={`${primaryBtn} text-sm py-1`}>{draft.busy ? 'Creating...' : 'Create field'}</button>
                          <button type="button" onClick={() => setFieldDraft(null)} className={`${ghostBtn} text-sm py-1`}>Cancel</button>
                        </div>
                        <p className="text-xs text-gray-400 dark:text-gray-500">It is added to your gym's member fields, so it also appears when adding or editing a member, and as a column you can show in the member list.</p>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {missingRequired.length > 0 && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400 mt-2">
                Still needed: {missingRequired.map((f) => f.label).join(', ')}
              </p>
            )}
          </section>

          {/* Plans: named in the file (each matched to one of the gym's plans), and/or one for everyone without one */}
          <section aria-label="Plans">
              <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-1">{planCol !== -1 && filePlans.length > 0 ? '2. Match your plans' : '2. Plan'}</h3>
              {planCol === -1 ? (
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  Your file has no plan column. Choose a plan for everyone below{canCreate ? ', or create one' : ''}, or import without plans.
                  {branchPlans.length === 0 && ' This branch has no plans yet.'}
                </p>
              ) : filePlans.length === 0 ? (
                <p className="text-xs text-gray-500 dark:text-gray-400">The plan column is empty. Pick a plan below for everyone, or import without plans.</p>
              ) : (
                <>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">
                    These are the plan names in your file. Pick which of your plans each one is. Names that already match a plan are filled in; change them if they are wrong.
                  </p>
                  <ul className="space-y-2">
                    {filePlans.map((fp) => {
                      const chosen = planChoices[fp.key];
                      const creating = chosen === NEW_PLAN;
                      const value = creating ? NEW_PLAN : planMap[fp.key] || '';
                      const auto = !planChoices[fp.key] && !!planMap[fp.key];
                      const suggestion = !value ? suggestPlan(fp.name, branchPlans) : null;
                      const d = draftFor(fp.name);
                      return (
                        <li key={fp.key} className={`rounded border p-3 space-y-2 ${value && !creating ? 'border-gray-200 dark:border-gray-700' : 'border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/20'}`}>
                          <div className="grid grid-cols-1 sm:grid-cols-[1fr_16rem] gap-2 sm:items-center">
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{fp.name}</div>
                              <div className="text-xs text-gray-500 dark:text-gray-400">
                                {fp.count} member{fp.count === 1 ? '' : 's'}
                                {auto && <span className="ml-2 text-green-700 dark:text-green-400">matched by name</span>}
                              </div>
                            </div>
                            <select
                              aria-label={`Which plan is ${fp.name}`}
                              value={value}
                              onChange={(e) => setPlanChoices((prev) => ({ ...prev, [fp.key]: e.target.value }))}
                              className={`${inputClass} w-full`}
                            >
                              <option value="" disabled>Choose a plan…</option>
                              {branchPlans.map((p) => <option key={p._id} value={p._id}>{p.name} · {planLengthLabel(p)} · {rupees(p.price)}</option>)}
                              <option value={NO_PLAN}>Import without a plan</option>
                              {canCreate && <option value={NEW_PLAN}>+ Create a new plan…</option>}
                            </select>
                          </div>
                          {suggestion && (
                            <p className="text-xs text-gray-600 dark:text-gray-300">
                              Looks like <span className="font-medium">{suggestion.name}</span>?{' '}
                              <button type="button" onClick={() => setPlanChoices((prev) => ({ ...prev, [fp.key]: suggestion._id }))} className="font-medium text-accent-strong hover:underline dark:font-normal dark:text-blue-400">Use it</button>
                            </p>
                          )}
                          {value === NO_PLAN && <p className="text-xs text-gray-500 dark:text-gray-400">These members are imported with no plan and no payment.</p>}
                          {!canCreate && !value && <p className="text-xs text-gray-400 dark:text-gray-500">Not in the list? Ask the gym owner to create the plan, or import these members without one.</p>}
                          {creating && (
                            <div className="rounded border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 p-3 space-y-2">
                              <div className="text-xs font-medium text-gray-700 dark:text-gray-200">New plan named “{fp.name}”</div>
                              <div className="flex flex-wrap gap-2 items-center">
                                <select aria-label={`Length of ${fp.name}`} value={d.durationUnit} onChange={(e) => setDraft(fp.name, { durationUnit: e.target.value })} className={inputClass}>
                                  {DURATIONS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                                </select>
                                <input aria-label={`Price of ${fp.name}`} type="number" min="0" placeholder="Price ₹" value={d.price} onChange={(e) => setDraft(fp.name, { price: e.target.value })} className={`${inputClass} w-28`} />
                                <button type="button" onClick={() => createPlan(fp.name)} disabled={d.busy} className={`${primaryBtn} text-sm py-1`}>{d.busy ? 'Creating...' : 'Create plan'}</button>
                                <button type="button" onClick={() => setPlanChoices((prev) => { const next = { ...prev }; delete next[fp.key]; return next; })} className={`${ghostBtn} text-sm py-1`}>Cancel</button>
                              </div>
                              {d.error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{d.error}</p>}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
              <div className="mt-3">
                <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">{planCol === -1 ? 'Plan for everyone in this file (optional)' : 'Plan for rows with no plan in the file (optional)'}</label>
                <select
                  aria-label="Plan for members without one of their own"
                  value={batchDraft ? NEW_BATCH : batchPlanId}
                  onChange={(e) => {
                    if (e.target.value === NEW_BATCH) setBatchDraft({ name: '', durationUnit: 'monthly', price: '', busy: false, error: '' });
                    else { setBatchDraft(null); setBatchPlanId(e.target.value); }
                  }}
                  className={`${inputClass} w-full sm:w-1/2`}
                >
                  <option value="">— None —</option>
                  {branchPlans.map((p) => <option key={p._id} value={p._id}>{p.name} ({rupees(p.price)})</option>)}
                  {canCreate && <option value={NEW_BATCH}>+ Create a new plan…</option>}
                </select>
                {!canCreate && branchPlans.length === 0 && <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">There are no plans yet. Ask the gym owner to create one, or import without plans.</p>}
                {batchDraft && (
                  <div className="mt-2 rounded border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 p-3 space-y-2">
                    <div className="text-xs font-medium text-gray-700 dark:text-gray-200">New plan, given to every member who has none</div>
                    <div className="flex flex-wrap gap-2 items-center">
                      <input aria-label="New plan name" maxLength={60} placeholder="Plan name, e.g. Monthly" value={batchDraft.name} onChange={(e) => setBatchDraft({ ...batchDraft, name: e.target.value })} className={`${inputClass} w-48`} />
                      <select aria-label="Length of the new plan" value={batchDraft.durationUnit} onChange={(e) => setBatchDraft({ ...batchDraft, durationUnit: e.target.value })} className={inputClass}>
                        {DURATIONS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                      </select>
                      <input aria-label="Price of the new plan" type="number" min="0" placeholder="Price ₹" value={batchDraft.price} onChange={(e) => setBatchDraft({ ...batchDraft, price: e.target.value })} className={`${inputClass} w-28`} />
                      <button type="button" onClick={createBatchPlan} disabled={batchDraft.busy} className={`${primaryBtn} text-sm py-1`}>{batchDraft.busy ? 'Creating...' : 'Create plan'}</button>
                      <button type="button" onClick={() => setBatchDraft(null)} className={`${ghostBtn} text-sm py-1`}>Cancel</button>
                    </div>
                    {batchDraft.error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{batchDraft.error}</p>}
                    <p className="text-xs text-gray-400 dark:text-gray-500">The plan is added to your gym's plans, offered at every branch. Each member who gets it is recorded with one cash payment at its price.</p>
                  </div>
                )}
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
                {payments.count > 0 && existingMembers
                  ? 'These are existing members: no payments are recorded, so your revenue does not change.'
                  : payments.count > 0
                  ? <>This import records <span className="font-medium">{payments.count}</span> cash payment{payments.count === 1 ? '' : 's'} totalling <span className="font-medium">{rupees(payments.total)}</span>, one for each member who gets a plan, at the plan's price. Check the plans above are right before importing.</>
                  : 'No member gets a plan, so no payments are recorded.'}
              </p>
              {payments.count > 0 && (
                <label className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-200 mt-2">
                  <input type="checkbox" checked={existingMembers} onChange={(e) => setExistingMembers(e.target.checked)} className="mt-1" />
                  These are my existing members who already paid: do not record new payments (keeps your revenue reports right)
                </label>
              )}
          </section>

          {/* Checks before anything is written */}
          <section aria-label="Checks">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-1">3. Check</h3>
            <ul className="text-xs space-y-1">
              {badDates > 0 && <li role="alert" className="text-red-600 dark:text-red-400">{badDates} row(s) have a date that could not be read (shown in the Note column) and will be skipped. Dates should look like 31/01/2026 (day first) or 2026-01-31.</li>}
              {incomplete > 0 && <li className="text-amber-700 dark:text-amber-400">{incomplete} row(s) are missing a name or phone and will be skipped.</li>}
              {duplicateRows.size > 0 && (
                <li className="text-amber-700 dark:text-amber-400">
                  {existing.rows.size > 0 && <>{existing.rows.size} row(s) have a phone number that already belongs to a member of your gym. </>}
                  {repeats.size > 0 && <>{repeats.size} row(s) repeat a phone number from earlier in this file.</>}
                </li>
              )}
              {existing.failed && <li className="text-gray-500 dark:text-gray-400">Could not check your existing members for duplicates. The import still skips them if you leave the box below ticked.</li>}
              {tooMany && <li role="alert" className="text-red-600 dark:text-red-400">This file has {rows.length} rows; the limit is {MAX_ROWS} per upload. Split it into smaller files.</li>}
              {incomplete === 0 && badDates === 0 && duplicateRows.size === 0 && !tooMany && phoneMapped && <li className="text-green-700 dark:text-green-400">No problems found.</li>}
            </ul>
            {(duplicateRows.size > 0 || existing.failed) && (
              <label className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-200 mt-2">
                <input type="checkbox" checked={skipDuplicates} onChange={(e) => setSkipDuplicates(e.target.checked)} className="mt-1" />
                Skip rows whose phone number is already in my gym or repeats in this file (recommended)
              </label>
            )}
          </section>

          {/* Preview: the file's own columns, in its own order */}
          <section aria-label="Preview">
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">Preview (first {previewRows.length} of {rawRows.length} rows). Greyed columns are not imported.</p>
            <div className="overflow-x-auto border border-gray-200 dark:border-gray-700 rounded">
              <table className="w-full text-xs text-left">
                <thead className="bg-gray-50 dark:bg-gray-900/40 text-gray-500 dark:text-gray-400">
                  <tr>
                    <th className="px-2 py-1 font-medium">#</th>
                    {previewCols.map((c) => (
                      <th key={c} className={`px-2 py-1 font-medium whitespace-nowrap ${targets[c] ? '' : 'opacity-50'}`}>
                        <div>{String(headers[c]).trim() || `Column ${c + 1}`}</div>
                        <div className="font-normal text-[11px]">{targets[c] ? `→ ${targetLabel(targets[c])}` : 'not imported'}</div>
                      </th>
                    ))}
                    <th className="px-2 py-1 font-medium">Note</th>
                  </tr>
                </thead>
                <tbody className="text-gray-700 dark:text-gray-200">
                  {previewRows.map((raw, i) => {
                    const row = rows[i];
                    const note = !row.name || !row.phone ? 'Missing name or phone' : row.dateProblem ? `Unreadable date: ${row.dateProblem}` : skipDuplicates && duplicateRows.has(i) ? `Skipped: ${duplicateRows.get(i)}` : '';
                    return (
                      <tr key={i} className="border-t border-gray-200 dark:border-gray-700">
                        <td className="px-2 py-1 text-gray-400">{i + 1}</td>
                        {previewCols.map((c) => <td key={c} className={`px-2 py-1 whitespace-nowrap ${targets[c] ? '' : 'opacity-40'}`}>{showCell(raw[c]) || '—'}</td>)}
                        <td className="px-2 py-1 text-amber-700 dark:text-amber-400 whitespace-nowrap">{note}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {importError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{importError}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={handleImport} disabled={!canImport} className={primaryBtn}>
              {submitting ? 'Importing...' : `Import ${willImport} Member${willImport === 1 ? '' : 's'}`}
            </button>
            <button type="button" onClick={() => (tables.length > 1 && qi === 0 ? setStep('tables') : reset())} className={ghostBtn}>Back</button>
            {planBlocked && <span className="text-xs text-amber-700 dark:text-amber-400">Choose a plan for every name above ({undecided.length} left), or pick “Import without a plan”.</span>}
            {fieldDraft && <span className="text-xs text-amber-700 dark:text-amber-400">Finish or cancel the new field first.</span>}
            {batchDraft && <span className="text-xs text-amber-700 dark:text-amber-400">Finish or cancel the new plan first.</span>}
          </div>
        </div>
      )}

      {step === 'result' && result && (
        <div className="flex flex-col gap-3">
          {queue.length > 1 && <p className="text-xs text-gray-500 dark:text-gray-400">Table {qi + 1} of {queue.length}: {queue[qi]?.label} into {branchName(branchId)}</p>}
          <p className="text-sm text-gray-700 dark:text-gray-200">
            <span className="text-green-600 dark:text-green-400 font-medium">{result.succeeded} imported</span>
            {result.failed > 0 && <> · <span className="text-red-600 dark:text-red-400 font-medium">{result.failed} not imported</span></>}
            {result.paymentsRecorded > 0 && <> · {result.paymentsRecorded} payment{result.paymentsRecorded === 1 ? '' : 's'} recorded</>}
          </p>
          {result.failed > 0 && (
            <>
              <div className="overflow-x-auto border border-gray-200 dark:border-gray-700 rounded max-h-56 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-gray-50 dark:bg-gray-900/40 text-gray-500 dark:text-gray-400">
                    <tr><th className="px-2 py-1">Row</th><th className="px-2 py-1">Name</th><th className="px-2 py-1">Reason</th></tr>
                  </thead>
                  <tbody className="text-gray-700 dark:text-gray-200">
                    {result.results.filter((r) => !r.success).map((r) => (
                      <tr key={r.row} className="border-t border-gray-200 dark:border-gray-700">
                        <td className="px-2 py-1">{r.row + 1}</td>
                        <td className="px-2 py-1">{r.name || '—'}</td>
                        <td className="px-2 py-1">{r.error}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button onClick={downloadFailedCsv} className="text-sm font-medium text-accent-strong hover:underline dark:font-normal dark:text-blue-400 self-start">
                Download these rows as CSV
              </button>
            </>
          )}
          {!hasNext && done.length > 1 && (
            <div className="rounded border border-gray-200 dark:border-gray-700 p-3 text-sm text-gray-700 dark:text-gray-200">
              <div className="font-medium mb-1">All tables</div>
              <ul className="space-y-0.5">
                {done.map((d, i) => (
                  <li key={i}>{d.label} into {d.branchName}: <span className="text-green-700 dark:text-green-400">{d.result.succeeded} imported</span>{d.result.failed > 0 && <>, <span className="text-red-600 dark:text-red-400">{d.result.failed} not imported</span></>}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex gap-2 pt-2">
            {hasNext
              ? <button type="button" onClick={nextTable} className={primaryBtn}>Next table: {queue[qi + 1]?.label}</button>
              : <button type="button" onClick={handleClose} className={primaryBtn}>Done</button>}
            {hasNext
              ? <button type="button" onClick={handleClose} className={ghostBtn}>Stop here</button>
              : <button type="button" onClick={reset} className={ghostBtn}>Upload Another File</button>}
          </div>
        </div>
      )}
    </Modal>
  );
}
