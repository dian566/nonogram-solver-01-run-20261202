// Nonogram solver: exact line propagation (forward/backward DP) + belief-propagation
// ordering + trail-based depth-first search with chronological backtracking.
//
// Design (all deterministic, work-counted, no clock, no randomness):
//  - propagate(): exact line solving to a fixed point, with dirty-line queues and a
//    trail of assignments, so backtracking is O(undone cells).
//  - runBP(): loopy belief propagation over the row/column line factors. Each line
//    factor sends per-cell messages computed by a weighted forward/backward DP over
//    its placements; the target cell's own incoming message is divided out, so the
//    messages do not self-reinforce. The resulting beliefs order the branching
//    (most certain cell first, likeliest value first).
//  - DFS branches on the most-certain unknown cell in BP order, with incremental
//    propagation after each decision and chronological backtracking on contradiction.
//  - Every puzzle is work-budgeted in line solves; on exhaustion the partial grid
//    is still written out in the stated format (unknown cells as '.'). A global
//    work cap across the whole set (650k line solves) keeps the total run well
//    under the 60 s wall even when several puzzles are hard: after the cap each
//    remaining puzzle still gets a 15k floor, enough for easy ones to solve.
//
// Node 22, no dependencies, no install. Reads /input/<id>/puzzle.txt, writes
// /output/<id>/solution.txt (MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------- line solving
const MAXL = 256;
const MAXK = 128;
const _emptyBefore = new Int32Array(MAXL + 1);
const _filledBefore = new Int32Array(MAXL + 1);
const _fwdB = new Uint8Array((MAXK + 1) * (MAXL + 1));
const _bwdB = new Uint8Array((MAXK + 1) * (MAXL + 2));
const _canEmpty = new Uint8Array(MAXL);
const _fillMark = new Int32Array(MAXL + 1);

// One line solved exactly: writes the cells every consistent placement agrees on
// into `out`, returns false when no placement fits (contradiction).
function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  const emptyBefore = _emptyBefore;
  const filledBefore = _filledBefore;
  for (let i = 0; i < L; i++) {
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => emptyBefore[b] - emptyBefore[a] === 0;
  const noFilled = (a, b) => filledBefore[b] - filledBefore[a] === 0;
  const W1 = L + 1;
  const fwd = _fwdB;
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    for (let i = 1; i <= L; i++) {
      let ok = fwd[j * W1 + i - 1] === 1 && line[i - 1] !== FILLED;
      const s = i - len;
      if (!ok && s >= 0 && noEmpty(s, i)) {
        if (j === 1) ok = fwd[s] === 1;
        else ok = s >= 1 && line[s - 1] !== FILLED && fwd[(j - 1) * W1 + s - 1] === 1;
      }
      fwd[j * W1 + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;
  const W2 = L + 2;
  const bwd = _bwdB;
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[j * W2 + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        if (j === k - 1) ok = bwd[k * W2 + e] === 1;
        else ok = e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      }
      bwd[j * W2 + i] = ok ? 1 : 0;
    }
  }
  const canEmpty = _canEmpty;
  const fillMark = _fillMark;
  for (let c = 0; c <= L; c++) { canEmpty[c] = 0; fillMark[c] = 0; }
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) { canEmpty[c] = 1; break; }
    }
  }
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      fillMark[s]++; fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const f = run > 0;
    const e = canEmpty[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

// Whether a fully assigned line matches its clue.
function lineOk(cells, clue) {
  let bi = 0;
  let run = 0;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === FILLED) run++;
    else if (run > 0) {
      if (bi >= clue.length || clue[bi] !== run) return false;
      bi++;
      run = 0;
    }
  }
  if (run > 0) {
    if (bi >= clue.length || clue[bi] !== run) return false;
    bi++;
  }
  return bi === clue.length;
}

function verifyPuzzle(p, grid) {
  for (let y = 0; y < p.height; y++) {
    if (!lineOk(grid.subarray(y * p.width, (y + 1) * p.width), p.rows[y])) return false;
  }
  const col = new Int8Array(p.height);
  for (let x = 0; x < p.width; x++) {
    for (let y = 0; y < p.height; y++) col[y] = grid[y * p.width + x];
    if (!lineOk(col, p.cols[x])) return false;
  }
  return true;
}

// ------------------------------------------------------- belief propagation
const _fwdF = new Float64Array((MAXK + 1) * (MAXL + 1));
const _bwdF = new Float64Array((MAXK + 1) * (MAXL + 2));
const _diffF = new Float64Array(MAXL + 1);
const _logQ = new Float64Array(MAXL + 1);
const _logOM = new Float64Array(MAXL + 1);
const _emptyPref = new Int32Array(MAXL + 2);
const _filledPref = new Int32Array(MAXL + 2);
const _qC = new Float64Array(MAXL);

// Weighted line marginals: prior q[c] = P(cell filled) from the other direction.
// Writes msg[c] = P(cell filled | line constraint, priors of the other cells) —
// each cell's own prior is divided out, so messages cannot self-reinforce.
// Returns false when no placement fits.
function lineMessages(line, clue, qIn, msg) {
  const L = line.length;
  const k = clue.length;
  const W1 = L + 1;
  const W2 = L + 2;
  const fwd = _fwdF;
  const bwd = _bwdF;
  const diff = _diffF;
  const q = _qC;
  for (let i = 0; i < L; i++) {
    const v = qIn[i];
    q[i] = v < 1e-9 ? 1e-9 : v > 1 - 1e-9 ? 1 - 1e-9 : v;
  }
  _logQ[0] = 0;
  _logOM[0] = 0;
  for (let i = 0; i < L; i++) {
    _emptyPref[i + 1] = _emptyPref[i] + (line[i] === EMPTY ? 1 : 0);
    _filledPref[i + 1] = _filledPref[i] + (line[i] === FILLED ? 1 : 0);
    _logQ[i + 1] = _logQ[i] + Math.log(q[i]);
    _logOM[i + 1] = _logOM[i] + Math.log(1 - q[i]);
  }
  _emptyPref[L + 1] = _emptyPref[L];
  _filledPref[L + 1] = _filledPref[L];
  const noEmpty = (a, b) => _emptyPref[b] - _emptyPref[a] === 0;
  const noFilled = (a, b) => _filledPref[b] - _filledPref[a] === 0;
  const blockW = (a, b) => Math.exp(_logQ[b] - _logQ[a]);
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? Math.exp(_logOM[i]) : 0;
  for (let j = 1; j <= k; j++) fwd[j * W1] = 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    let mx = 0;
    for (let i = 1; i <= L; i++) {
      let v = 0;
      if (line[i - 1] !== FILLED) v += fwd[j * W1 + i - 1] * (1 - q[i - 1]);
      const s = i - len;
      if (s >= 0 && noEmpty(s, i)) {
        const bw = blockW(s, i);
        if (j === 1) v += fwd[s] * bw;
        else if (s >= 1 && line[s - 1] !== FILLED) v += fwd[(j - 1) * W1 + s - 1] * (1 - q[s - 1]) * bw;
      }
      fwd[j * W1 + i] = v;
      if (v > mx) mx = v;
    }
    if (mx > 1e150) { const sc = 1e-150; for (let t = 0; t <= j * W1 + L; t++) fwd[t] *= sc; }
    else if (mx > 0 && mx < 1e-150) { const sc = 1e150; for (let t = 0; t <= j * W1 + L; t++) fwd[t] *= sc; }
  }
  const total = fwd[k * W1 + L];
  if (!(total > 0)) return false;
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? Math.exp(_logOM[L] - _logOM[i]) : 0;
  for (let j = 0; j < k; j++) bwd[j * W2 + L] = 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    let mx = 0;
    for (let i = L - 1; i >= 0; i--) {
      let v = 0;
      if (line[i] !== FILLED) v += bwd[j * W2 + i + 1] * (1 - q[i]);
      const e = i + len;
      if (e <= L && noEmpty(i, e)) {
        const bw = blockW(i, e);
        if (j === k - 1) v += bwd[k * W2 + e] * bw;
        else if (e < L && line[e] !== FILLED) v += bwd[(j + 1) * W2 + e + 1] * (1 - q[e]) * bw;
      }
      bwd[j * W2 + i] = v;
      if (v > mx) mx = v;
    }
    if (mx > 1e150) { const sc = 1e-150; for (let t = j * W2; t < (k + 1) * W2; t++) bwd[t] *= sc; }
    else if (mx > 0 && mx < 1e-150) { const sc = 1e150; for (let t = j * W2; t < (k + 1) * W2; t++) bwd[t] *= sc; }
  }
  for (let c = 0; c <= L; c++) diff[c] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const bw = blockW(s, s + len);
      const left = j === 0 ? fwd[s] : s >= 1 && line[s - 1] !== FILLED ? fwd[j * W1 + s - 1] * (1 - q[s - 1]) : 0;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * W2 + e] : e < L && line[e] !== FILLED ? bwd[(j + 1) * W2 + e + 1] * (1 - q[e]) : 0;
      if (!right) continue;
      const w = left * bw * right;
      diff[s] += w;
      diff[e] -= w;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += diff[c];
    msg[c] = run / total;
  }
  // Divide out each cell's own prior (factor-to-variable message excludes it).
  for (let c = 0; c < L; c++) {
    const p = Math.min(1 - 1e-9, Math.max(1e-9, msg[c]));
    const qc = q[c];
    const odds = (p / (1 - p)) * ((1 - qc) / qc);
    msg[c] = Math.min(1 - 1e-9, Math.max(1e-9, odds / (1 + odds)));
  }
  return true;
}

function runBP(p, grid, iters, damp) {
  const W = p.width;
  const H = p.height;
  const N = W * H;
  let filled = 0;
  for (const cl of p.rows) for (const b of cl) filled += b;
  const dens = filled / N;
  const rowMsg = new Float64Array(N).fill(dens);
  const colMsg = new Float64Array(N).fill(dens);
  const belief = new Float64Array(N).fill(dens);
  const q = new Float64Array(Math.max(W, H));
  const msg = new Float64Array(Math.max(W, H));
  const line = new Int8Array(Math.max(W, H));
  for (let it = 0; it < iters; it++) {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        line[x] = grid[y * W + x];
        q[x] = grid[y * W + x] === UNKNOWN ? colMsg[y * W + x] : grid[y * W + x] === FILLED ? 1 - 1e-9 : 1e-9;
      }
      if (!lineMessages(line.subarray(0, W), p.rows[y], q.subarray(0, W), msg)) return { ok: false, belief };
      for (let x = 0; x < W; x++) rowMsg[y * W + x] = damp * rowMsg[y * W + x] + (1 - damp) * msg[x];
    }
    for (let x = 0; x < W; x++) {
      for (let y = 0; y < H; y++) {
        line[y] = grid[y * W + x];
        q[y] = grid[y * W + x] === UNKNOWN ? rowMsg[y * W + x] : grid[y * W + x] === FILLED ? 1 - 1e-9 : 1e-9;
      }
      if (!lineMessages(line.subarray(0, H), p.cols[x], q.subarray(0, H), msg)) return { ok: false, belief };
      for (let y = 0; y < H; y++) colMsg[y * W + x] = damp * colMsg[y * W + x] + (1 - damp) * msg[y];
    }
    for (let i = 0; i < N; i++) {
      if (grid[i] !== UNKNOWN) {
        belief[i] = grid[i] === FILLED ? 1 : 0;
        continue;
      }
      const r = Math.min(0.9999, Math.max(0.0001, rowMsg[i]));
      const c = Math.min(0.9999, Math.max(0.0001, colMsg[i]));
      const odds = (r / (1 - r)) * (c / (1 - c));
      belief[i] = odds / (1 + odds);
    }
  }
  return { ok: true, belief };
}

// ------------------------------------------------------------------- solver
// Work budget per puzzle, counted in line solves (deterministic, never the clock).
const WORK_BUDGET = 400000;
// Global work cap across the whole set, plus a per-puzzle floor after it is hit.
let globalWork = 0;
const GLOBAL_WORK_LIMIT = 650000;
const WORK_FLOOR = 15000;

function solvePuzzle(p) {
  const budget = Math.min(WORK_BUDGET, Math.max(WORK_FLOOR, GLOBAL_WORK_LIMIT - globalWork));
  const W = p.width;
  const H = p.height;
  const N = W * H;
  const grid = new Int8Array(N);
  const trail = [];
  const rowDirty = new Uint8Array(H);
  const colDirty = new Uint8Array(W);
  const rowBuf = new Int8Array(W);
  const rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const colOut = new Int8Array(H);
  let lineSolves = 0;

  function propagate() {
    for (let more = true; more;) {
      more = false;
      for (let y = 0; y < H; y++) {
        if (!rowDirty[y]) continue;
        rowDirty[y] = 0;
        let unk = 0;
        for (let x = 0; x < W; x++) {
          rowBuf[x] = grid[y * W + x];
          if (rowBuf[x] === UNKNOWN) unk++;
        }
        if (!unk) {
          if (!lineOk(rowBuf, p.rows[y])) return 'contradiction';
          continue;
        }
        lineSolves++;
        globalWork++;
        if (!solveLine(rowBuf, p.rows[y], rowOut)) return 'contradiction';
        for (let x = 0; x < W; x++) {
          if (rowOut[x] !== rowBuf[x]) {
            grid[y * W + x] = rowOut[x];
            trail.push(y * W + x);
            colDirty[x] = 1;
            more = true;
          }
        }
      }
      for (let x = 0; x < W; x++) {
        if (!colDirty[x]) continue;
        colDirty[x] = 0;
        let unk = 0;
        for (let y = 0; y < H; y++) {
          colBuf[y] = grid[y * W + x];
          if (colBuf[y] === UNKNOWN) unk++;
        }
        if (!unk) {
          if (!lineOk(colBuf, p.cols[x])) return 'contradiction';
          continue;
        }
        lineSolves++;
        globalWork++;
        if (!solveLine(colBuf, p.cols[x], colOut)) return 'contradiction';
        for (let y = 0; y < H; y++) {
          if (colOut[y] !== colBuf[y]) {
            grid[y * W + x] = colOut[y];
            trail.push(y * W + x);
            rowDirty[y] = 1;
            more = true;
          }
        }
      }
    }
    return 'stuck';
  }

  function undoTo(trailLen) {
    const rows = [];
    const cols = [];
    for (let t = trail.length - 1; t >= trailLen; t--) {
      const i = trail[t];
      grid[i] = UNKNOWN;
      rows.push((i / W) | 0);
      cols.push(i % W);
    }
    trail.length = trailLen;
    for (const y of rows) rowDirty[y] = 1;
    for (const x of cols) colDirty[x] = 1;
  }

  rowDirty.fill(1);
  colDirty.fill(1);
  let st = propagate();
  if (st === 'contradiction') return { grid, solved: false };
  if (trail.length === N) return { grid, solved: verifyPuzzle(p, grid) };

  const bp = runBP(p, grid, 40, 0.3);
  if (!bp.ok) return { grid, solved: false };
  const belief = bp.belief;
  const order = [];
  for (let i = 0; i < N; i++) if (grid[i] === UNKNOWN) order.push(i);
  order.sort((a, b) => Math.abs(belief[b] - 0.5) - Math.abs(belief[a] - 0.5));
  let orderPos = 0;
  const decisions = [];

  function nextCell() {
    while (orderPos < order.length && grid[order[orderPos]] !== UNKNOWN) orderPos++;
    if (orderPos < order.length) return order[orderPos];
    for (let i = 0; i < order.length; i++) {
      if (grid[order[i]] === UNKNOWN) {
        orderPos = i;
        return order[i];
      }
    }
    return -1;
  }

  while (true) {
    if (lineSolves > budget) return { grid, solved: false };
    st = propagate();
    if (st === 'contradiction') {
      let ok = false;
      while (decisions.length > 0) {
        const d = decisions[decisions.length - 1];
        if (!d.triedFlip) {
          d.triedFlip = true;
          undoTo(d.trailLen);
          grid[d.cell] = d.value === FILLED ? EMPTY : FILLED;
          trail.push(d.cell);
          rowDirty[(d.cell / W) | 0] = 1;
          colDirty[d.cell % W] = 1;
          ok = true;
          break;
        }
        decisions.pop();
        undoTo(decisions.length > 0 ? decisions[decisions.length - 1].trailLen : 0);
      }
      if (!ok) return { grid, solved: false };
      continue;
    }
    if (trail.length === N) return { grid, solved: verifyPuzzle(p, grid) };
    const cell = nextCell();
    if (cell < 0) return { grid, solved: verifyPuzzle(p, grid) };
    const value = belief[cell] >= 0.5 ? FILLED : EMPTY;
    decisions.push({ cell, value, triedFlip: false, trailLen: trail.length });
    grid[cell] = value;
    trail.push(cell);
    rowDirty[(cell / W) | 0] = 1;
    colDirty[cell % W] = 1;
  }
}

// ---------------------------------------------------------------------- io
function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [W, H] = lines[0].split(' ').map(Number);
  const parse = (s) => (s === '0' ? [] : s.split(' ').map(Number));
  return {
    width: W,
    height: H,
    rows: lines.slice(1, 1 + H).map(parse),
    cols: lines.slice(1 + H, 1 + H + W).map(parse),
  };
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const p = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const { grid } = solvePuzzle(p);
  const rows = [];
  for (let y = 0; y < p.height; y++) {
    let s = '';
    for (let x = 0; x < p.width; x++) s += grid[y * p.width + x] === FILLED ? '#' : '.';
    rows.push(s);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), rows.join('\n') + '\n');
}
