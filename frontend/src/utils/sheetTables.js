// Finds the member tables inside a spreadsheet, however the owner laid them out. Pure functions on rows of cells (arrays of
// arrays), so they are tested without a spreadsheet library. Layouts handled:
//   - one tab per branch                         (every tab is a table)
//   - several tables stacked on one tab           (separated by a blank row, each with its own header row)
//   - several tables side by side on one tab      (separated by a blank column)
//   - a title above a table                       ("Koramangala branch", on the row above or after a blank row)
//   - one table with a Branch column              (split into one table per branch name)
// and the usual mess: blank rows inside a table, repeated header rows, "Total" rows.

const norm = (v) => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const blank = (v) => v === undefined || v === null || String(v).trim() === '';
const isBlankRow = (row) => row.every(blank);

// Words that make a row look like a header row. The importer passes its own field aliases in; these cover the common case.
const DEFAULT_HEADER_WORDS = ['name', 'phone', 'mobile', 'email', 'plan', 'dob', 'gender', 'start date', 'member', 'contact'];

const BRANCH_HEADERS = new Set(['branch', 'branch name', 'centre', 'center', 'location', 'gym', 'gym name', 'outlet']);
const TOTAL_ROW = /^(grand\s+)?(total|sum|subtotal|count)\b/i;

const countHeaderWords = (row, words) => row.filter((c) => {
  const n = norm(c);
  return n && words.some((w) => n === w || n.includes(w));
}).length;

// Consecutive non-empty column ranges: [[from, to], ...] (inclusive). A fully empty column separates two tables.
const columnBands = (rows) => {
  const width = Math.max(0, ...rows.map((r) => r.length));
  const used = Array.from({ length: width }, (_, c) => rows.some((r) => !blank(r[c])));
  const bands = [];
  let start = null;
  for (let c = 0; c <= width; c += 1) {
    if (c < width && used[c]) { if (start === null) start = c; } else if (start !== null) { bands.push([start, c - 1]); start = null; }
  }
  return bands;
};

// Consecutive non-empty row ranges, as arrays of rows.
const rowBlocks = (rows) => {
  const blocks = [];
  let cur = [];
  rows.forEach((r) => { if (isBlankRow(r)) { if (cur.length) blocks.push(cur); cur = []; } else cur.push(r); });
  if (cur.length) blocks.push(cur);
  return blocks;
};

const titleOf = (rows) => rows.map((r) => r.filter((c) => !blank(c)).map((c) => String(c).trim()).join(' ')).filter(Boolean).join(' - ');

/** Which row of a block is the header: the one that looks most like column names, within the first few rows. */
const headerIndex = (block, words) => {
  let best = -1;
  let bestScore = 0;
  block.slice(0, 4).forEach((row, i) => {
    const score = countHeaderWords(row, words);
    if (score > bestScore) { best = i; bestScore = score; }
  });
  if (best !== -1) return { index: best, recognised: true };
  // No recognisable column names: the first row with at least two filled cells (a title is usually a single cell).
  const i = block.slice(0, 4).findIndex((row) => row.filter((c) => !blank(c)).length >= 2);
  return { index: i, recognised: false };
};

/**
 * @param {{name:string, rows:any[][]}[]} sheets
 * @param {{ branches?: {_id:string,name:string}[], headerWords?: string[] }} options
 * @returns tables: [{ id, sheet, title, label, headers, rows, skipped, branchId }]
 */
export const findTables = (sheets, { branches = [], headerWords = DEFAULT_HEADER_WORDS } = {}) => {
  const words = headerWords.map(norm).filter(Boolean);
  const found = [];
  sheets.forEach((sheet) => {
    const rows = (sheet.rows || []).map((r) => (Array.isArray(r) ? r : []));
    const perSheet = [];
    columnBands(rows).forEach(([from, to]) => {
      const band = rows.map((r) => r.slice(from, to + 1));
      let pendingTitle = '';
      let last = null; // the previous table in this band, which a blank row may only have interrupted
      const tidy = (headers, cells) => {
        const first = cells.find((c) => !blank(c));
        const repeatsHeader = cells.every((c, i) => blank(c) || norm(c) === norm(headers[i]));
        return !(repeatsHeader || TOTAL_ROW.test(String(first).trim()));
      };
      rowBlocks(band).forEach((block) => {
        const only = block.length === 1 && block[0].filter((c) => !blank(c)).length === 1;
        if (only) { pendingTitle = titleOf(block); return; } // a lone line above a table is its title
        const { index: h, recognised } = headerIndex(block, words);
        if (h === -1) { pendingTitle = ''; return; }
        // No titles and no column names, or the same column names again: the same table, only interrupted by a blank row.
        const again = last && !pendingTitle && h === 0 && (!recognised || headerKey(block[0].map((c) => String(c ?? '').trim())) === headerKey(last.headers));
        if (again) {
          const rowsAfter = recognised ? block.slice(1) : block;
          rowsAfter.forEach((r) => {
            const cells = last.headers.map((_, i) => (r[i] === undefined ? '' : r[i]));
            if (cells.every(blank)) return;
            if (tidy(last.headers, cells)) last.rows.push(cells); else last.skipped += 1;
          });
          if (recognised) last.skipped += 1; // the repeated header line itself
          return;
        }
        const headerRow = block[h].map((c) => (blank(c) ? '' : String(c).trim()));
        // a trailing run of unnamed empty columns is not part of the table
        let width = headerRow.length;
        while (width > 0 && !headerRow[width - 1] && block.slice(h + 1).every((r) => blank(r[width - 1]))) width -= 1;
        const headers = headerRow.slice(0, width);
        let skipped = 0;
        const data = [];
        block.slice(h + 1).forEach((r) => {
          const cells = headers.map((_, i) => (r[i] === undefined ? '' : r[i]));
          if (cells.every(blank)) return;
          if (!tidy(headers, cells)) { skipped += 1; return; }
          data.push(cells);
        });
        if (!data.length) { pendingTitle = ''; return; }
        const title = [pendingTitle, titleOf(block.slice(0, h))].filter(Boolean).join(' - ');
        pendingTitle = '';
        last = { sheet: sheet.name, title, headers, rows: data, skipped };
        perSheet.push(last);
      });
    });
    perSheet.forEach((t, i) => {
      const label = t.title || (perSheet.length > 1 ? `${sheet.name} (table ${i + 1})` : sheet.name);
      found.push({ ...t, label });
    });
  });

  // One table with a Branch column becomes one table per branch named in it.
  const split = found.flatMap((t) => splitByBranchColumn(t, branches));
  return split.map((t, i) => ({ ...t, id: `t${i}`, branchId: t.branchId || guessBranch(t, branches) }));
};

/** The gym's branch a table most likely belongs to, from its title or tab name. '' when it is not clear. */
export const guessBranch = (table, branches) => {
  if (branches.length === 1) return branches[0]._id; // one branch: nothing to choose
  const candidates = [table.title, table.sheet, table.label].map(norm).filter(Boolean);
  const named = branches.map((b) => ({ id: b._id, n: norm(b.name) })).filter((b) => b.n.length >= 3);
  for (const c of candidates) {
    const exact = named.filter((b) => b.n === c);
    if (exact.length === 1) return exact[0].id;
  }
  for (const c of candidates) {
    const loose = named.filter((b) => c.includes(b.n) || b.n.includes(c));
    if (loose.length === 1) return loose[0].id;
  }
  return '';
};

const splitByBranchColumn = (table, branches) => {
  const col = table.headers.findIndex((h) => BRANCH_HEADERS.has(norm(h)));
  if (col === -1) return [table];
  const values = new Map(); // normalised value -> { name, rows }
  table.rows.forEach((r) => {
    const raw = String(r[col] ?? '').trim();
    const key = norm(raw) || '(no branch)';
    if (!values.has(key)) values.set(key, { name: raw || '(no branch)', rows: [] });
    values.get(key).rows.push(r);
  });
  const matched = [...values.keys()].filter((k) => branches.some((b) => norm(b.name) === k));
  // A column of values that are not branch names (a "Location" of areas, say) is just data: leave the table whole.
  if (!matched.length) return [table];
  return [...values.entries()].map(([key, v]) => {
    const branch = branches.find((b) => norm(b.name) === key);
    return { ...table, rows: v.rows, title: v.name, label: `${table.label}: ${v.name}`, branchId: branch ? branch._id : '' };
  });
};

/** Normalised header signature: two tables with the same one can share their column mapping. */
export const headerKey = (headers) => headers.map(norm).join('|');
