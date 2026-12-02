// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
//
// Approach: exact line solving by dynamic programming (forward/backward
// feasibility over each row/column), propagated to a fixed point, plus
// deterministic depth-first search with backtracking when propagation
// stalls. The search budget is counted in work (DFS nodes), never in wall
// time, so two executions of the program write identical bytes.
//
// A line is solved exactly: for every unknown cell we decide whether some
// completion of the line (consistent with the known cells and the clue)
// fills it, empties it, or both. Cells forced one way in every completion
// are fixed. This is strictly stronger than the house baseline's
// line-guess 1.0.0, which only guesses single cells to a shallow depth.
//
// Input:  /input/<id>/puzzle.txt  ("W H", then H row clues, then W column
//          clues; an empty clue is "0").
// Output: /output/<id>/solution.txt ('#' filled, '.' empty, one line a row).
// Runtime: Node 22, built-in modules only, no network, no clock reads.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const EMPTY = 1;
const FILLED = 2;

// Deterministic work budgets. Nodes are one propagation run each; work
// is counted in line solves (the real cost driver: one full propagation
// of a 70x70 puzzle is ~140 of them). Both are work counts, never wall
// time, so two executions write identical bytes. The caps keep the
// whole 10-puzzle set far inside the 60 s wall budget.
const MAX_NODES_PER_PUZZLE = 5000;
const MAX_NODES_TOTAL = 40000;
const MAX_WORK_PER_PUZZLE = 50000;
const MAX_WORK_TOTAL = 200000;

let totalNodes = 0;
let totalWork = 0;
let puzzleWorkStart = 0;

// Thrown when a work budget is spent; unwinds the search to the
// partial-grid fallback in solvePuzzle.
class WorkExhausted extends Error {}

type Clues = number[][];

interface Puzzle {
  width: number;
  height: number;
  rows: Clues;
  cols: Clues;
}

function readPuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0]!.split(' ').map(Number);
  const clue = (l: string): number[] =>
    l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number);
  return {
    width: width!,
    height: height!,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

// Solve one line exactly. `line` holds UNKNOWN/EMPTY/FILLED per cell.
// `pref`/`suf`/`cnt` are scratch buffers of at least (n+1)*(m+1) entries.
// Returns { ok, count }: false on contradiction; otherwise `count` is the
// number of completions of the line (capped at COUNT_CAP), and every
// forced value (for currently-unknown cells) is written into `forced`
// (0 = not forced).
// The cap for completion counting. It must exceed LINE_BRANCH_MAX so a
// capped count means "too many to branch on", and it must be large
// enough that pickLine can rank lines by their true completion count:
// with a small cap every hard line reports the same number and the
// most-constrained-line heuristic goes blind. Counts are exact below
// this cap (Float64 holds integers exactly far beyond it).
const COUNT_CAP = 1000000000;

function solveLine(
  line: Int8Array,
  clues: number[],
  forced: Int8Array,
  pref: Uint8Array,
  suf: Uint8Array,
  cnt: Float64Array,
): { ok: boolean; count: number } {
  const n = line.length;
  const m = clues.length;
  if (++totalWork > MAX_WORK_TOTAL) throw new WorkExhausted();
  if (totalWork - puzzleWorkStart > MAX_WORK_PER_PUZZLE) throw new WorkExhausted();
  // pref[i][k]: first i cells hold the first k blocks, cell i-1 empty (or i==0).
  const at = (i: number, k: number): number => i * (m + 1) + k;
  pref.fill(0, 0, (n + 1) * (m + 1));
  suf.fill(0, 0, (n + 1) * (m + 1));
  pref[at(0, 0)] = 1;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k <= m; k++) {
      if (!pref[at(i, k)]) continue;
      // Cell i empty.
      if (line[i] !== FILLED) pref[at(i + 1, k)] = 1;
      // Block k starts at i.
      if (k < m) {
        const L = clues[k]!;
        if (i + L <= n) {
          let ok = true;
          for (let j = i; j < i + L; j++) if (line[j] === EMPTY) { ok = false; break; }
          if (ok && (i + L === n || line[i + L] !== FILLED)) {
            if (i + L === n) pref[at(n, k + 1)] = 1;
            else pref[at(i + L + 1, k + 1)] = 1;
          }
        }
      }
    }
  }
  if (!pref[at(n, m)]) return { ok: false, count: 0 };
  // suf[i][k]: cells i..n-1 hold blocks k..m-1, cell i-1 empty (or i==0).
  suf[at(n, m)] = 1;
  for (let i = n - 1; i >= 0; i--) {
    for (let k = m; k >= 0; k--) {
      let v = 0;
      // Cell i empty.
      if (line[i] !== FILLED && suf[at(i + 1, k)]) v = 1;
      // Block k starts at i.
      if (!v && k < m) {
        const L = clues[k]!;
        if (i + L <= n) {
          let ok = true;
          for (let j = i; j < i + L; j++) if (line[j] === EMPTY) { ok = false; break; }
          if (ok && (i + L === n || line[i + L] !== FILLED)) {
            if (i + L === n ? suf[at(n, k + 1)] : suf[at(i + L + 1, k + 1)]) v = 1;
          }
        }
      }
      suf[at(i, k)] = v;
    }
  }
  // Number of completions (capped), by the same transitions, counting.
  cnt.fill(0, 0, (n + 1) * (m + 1));
  cnt[at(0, 0)] = 1;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k <= m; k++) {
      const c = cnt[at(i, k)];
      if (!c) continue;
      if (line[i] !== FILLED) cnt[at(i + 1, k)] = Math.min(COUNT_CAP, cnt[at(i + 1, k)]! + c);
      if (k < m) {
        const L = clues[k]!;
        if (i + L <= n) {
          let ok = true;
          for (let j = i; j < i + L; j++) if (line[j] === EMPTY) { ok = false; break; }
          if (ok && (i + L === n || line[i + L] !== FILLED)) {
            if (i + L === n) cnt[at(n, k + 1)] = Math.min(COUNT_CAP, cnt[at(n, k + 1)]! + c);
            else cnt[at(i + L + 1, k + 1)] = Math.min(COUNT_CAP, cnt[at(i + L + 1, k + 1)]! + c);
          }
        }
      }
    }
  }
  const count = cnt[at(n, m)]!;
  // Possibly-empty and possibly-filled per cell.
  // prefEnd[i][k]: the first i cells hold the first k blocks with cell
  // i-1 filled as the last cell of block k-1 (a prefix pref[i][k] alone
  // cannot express, since it requires cell i-1 empty).
  const prefEnd = (i: number, k: number): boolean => {
    if (k < 1) return false;
    const L = clues[k - 1]!;
    if (i < L) return false;
    if (!pref[at(i - L, k - 1)]) return false;
    for (let j = i - L; j < i; j++) if (line[j] === EMPTY) return false;
    return true;
  };
  for (let i = 0; i < n; i++) {
    if (line[i] !== UNKNOWN) continue;
    let canEmpty = false;
    let canFilled = false;
    for (let k = 0; k <= m; k++) {
      if ((pref[at(i, k)] || prefEnd(i, k)) && suf[at(i + 1, k)]) { canEmpty = true; break; }
    }
    if (!canEmpty) {
      forced[i] = FILLED;
      continue;
    }
    for (let k = 0; k < m; k++) {
      const L = clues[k]!;
      for (let s = Math.max(0, i - L + 1); s <= i; s++) {
        if (s + L > n) break;
        if (!pref[at(s, k)]) continue;
        let ok = true;
        for (let j = s; j < s + L; j++) if (line[j] === EMPTY) { ok = false; break; }
        if (!ok) continue;
        if (s + L === n ? suf[at(n, k + 1)] : (line[s + L] !== FILLED && suf[at(s + L + 1, k + 1)])) {
          canFilled = true;
          break;
        }
      }
      if (canFilled) break;
    }
    if (!canFilled) forced[i] = EMPTY;
  }
  return { ok: true, count };
}

// Propagate one puzzle grid to a fixed point.
// Returns 'solved' | 'stuck' | 'contradiction'. Mutates grid in place.
// `counts` receives each line's completion count (capped) from its last
// solve at the fixed point, for the branching heuristic. When `seeds`
// is given, only those lines start on the worklist (incremental
// propagation after a single-cell guess, whose parent already reached a
// fixed point); otherwise every line starts on it.
function propagate(p: Puzzle, grid: Int8Array, counts: Float64Array, seeds?: number[]): string {
  const W = p.width;
  const H = p.height;
  // Worklist of lines: rows 0..H-1, cols H..H+W-1.
  const inQueue = new Uint8Array(H + W);
  const queue: number[] = [];
  const enqueue = (li: number): void => {
    if (!inQueue[li]) { inQueue[li] = 1; queue.push(li); }
  };
  if (seeds) for (const li of seeds) enqueue(li);
  else for (let li = 0; li < H + W; li++) enqueue(li);
  const maxLen = Math.max(W, H);
  const maxClues = Math.max(
    ...p.rows.map((c) => c.length),
    ...p.cols.map((c) => c.length),
  );
  const lineBuf = new Int8Array(maxLen);
  const forced = new Int8Array(maxLen);
  const pref = new Uint8Array((maxLen + 1) * (maxClues + 1));
  const suf = new Uint8Array((maxLen + 1) * (maxClues + 1));
  const cnt = new Float64Array((maxLen + 1) * (maxClues + 1));
  let qi = 0;
  while (qi < queue.length) {
    const li = queue[qi++]!;
    inQueue[li] = 0;
    const isRow = li < H;
    const len = isRow ? W : H;
    const clues = isRow ? p.rows[li]! : p.cols[li - H]!;
    for (let i = 0; i < len; i++) {
      lineBuf[i] = isRow ? grid[li * W + i]! : grid[i * W + (li - H)]!;
    }
    forced.fill(0);
    const r = solveLine(lineBuf.subarray(0, len), clues, forced, pref, suf, cnt);
    if (!r.ok) return 'contradiction';
    counts[li] = r.count;
    for (let i = 0; i < len; i++) {
      if (forced[i] !== 0 && lineBuf[i] === UNKNOWN) {
        if (isRow) {
          grid[li * W + i] = forced[i]!;
          enqueue(H + i);
        } else {
          grid[i * W + (li - H)] = forced[i]!;
          enqueue(i);
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return 'solved';
}

function isSolved(grid: Int8Array): boolean {
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return false;
  return true;
}

// Enumerate a line's completions (full EMPTY/FILLED assignments
// consistent with its known cells and clue), up to `cap` of them, in a
// fixed order. The recursion places blocks left to right; a known
// filled cell can only be passed inside a block, a known empty cell
// only outside one.
function enumerateLine(line: Int8Array, clues: number[], cap: number): Int8Array[] {
  const n = line.length;
  const m = clues.length;
  const out: Int8Array[] = [];
  const assign = new Int8Array(n);
  const rec = (pos: number, k: number): void => {
    if (out.length >= cap) return;
    if (k === m) {
      for (let i = pos; i < n; i++) {
        if (line[i] === FILLED) return;
        assign[i] = EMPTY;
      }
      out.push(assign.slice());
      return;
    }
    if (pos >= n) return;
    // Cell pos empty.
    if (line[pos] !== FILLED) {
      assign[pos] = EMPTY;
      rec(pos + 1, k);
      if (out.length >= cap) return;
    }
    // Block k starts at pos (needs the previous cell empty, and the
    // separator cell after the block empty-able).
    const L = clues[k]!;
    if (pos + L <= n && (pos === 0 || assign[pos - 1] === EMPTY) && (pos + L === n || line[pos + L] !== FILLED)) {
      let ok = true;
      for (let j = pos; j < pos + L; j++) if (line[j] === EMPTY) { ok = false; break; }
      if (ok) {
        for (let j = pos; j < pos + L; j++) assign[j] = FILLED;
        if (pos + L === n) {
          rec(n, k + 1);
        } else {
          assign[pos + L] = EMPTY;
          rec(pos + L + 1, k + 1);
        }
      }
    }
  };
  rec(0, 0);
  return out;
}

// The most constrained line: the row or column with the fewest
// completions (from propagation's counts) that still holds unknown
// cells. Returns its line index (rows 0..H-1, cols H..H+W-1) and count,
// or -1 when no unknown cell remains.
function pickLine(p: Puzzle, grid: Int8Array, counts: Float64Array): { li: number; count: number } {
  const W = p.width;
  const H = p.height;
  let bestLi = -1;
  let bestCount = Infinity;
  const scan = (isRow: boolean, li: number): void => {
    const count = counts[isRow ? li : H + li]!;
    if (count >= bestCount) return;
    const len = isRow ? W : H;
    for (let i = 0; i < len; i++) {
      const cell = isRow ? grid[li * W + i]! : grid[i * W + li]!;
      if (cell === UNKNOWN) {
        bestCount = count;
        bestLi = isRow ? li : H + li;
        return;
      }
    }
  };
  for (let y = 0; y < H; y++) scan(true, y);
  for (let x = 0; x < W; x++) scan(false, x);
  return { li: bestLi, count: bestCount };
}

const LINE_BRANCH_MAX = 16;

// Depth-first search with propagation at every node. Returns a solved
// grid, or null when the node budget is spent or no solution exists under
// the current assignments. Branching: when the most constrained line
// has at most LINE_BRANCH_MAX completions, try each of its completions
// in turn (fixing the whole line at once); otherwise guess one cell of
// that line. Propagation after a single-cell guess is incremental.
function search(
  p: Puzzle,
  grid: Int8Array,
  nodesLeft: { n: number },
  counts: Float64Array,
  seeds?: number[],
): Int8Array | null {
  if (nodesLeft.n <= 0 || totalNodes >= MAX_NODES_TOTAL) return null;
  nodesLeft.n--;
  totalNodes++;
  // Work on a private copy of the completion counts: a failed subtree's
  // propagation writes counts for its own grid, and reusing them here
  // would make pickLine branch on a line whose true count on this grid
  // exceeds the enumeration cap, silently pruning the solution.
  counts = counts.slice();
  const status = propagate(p, grid, counts, seeds);
  if (status === 'contradiction') return null;
  if (status === 'solved') return grid;
  const W = p.width;
  const H = p.height;
  const { li, count } = pickLine(p, grid, counts);
  if (li < 0) return grid;
  const isRow = li < H;
  const len = isRow ? W : H;
  const clues = isRow ? p.rows[li]! : p.cols[li - H]!;
  if (count <= LINE_BRANCH_MAX) {
    const line = new Int8Array(len);
    for (let i = 0; i < len; i++) line[i] = isRow ? grid[li * W + i]! : grid[i * W + (li - H)]!;
    const completions = enumerateLine(line, clues, LINE_BRANCH_MAX);
    for (const comp of completions) {
      const next = grid.slice();
      for (let i = 0; i < len; i++) {
        if (isRow) next[li * W + i] = comp[i]!;
        else next[i * W + (li - H)] = comp[i]!;
      }
      const solved = search(p, next, nodesLeft, counts);
      if (solved) return solved;
      if (nodesLeft.n <= 0 || totalNodes >= MAX_NODES_TOTAL) return null;
    }
    return null;
  }
  // Fall back to a single-cell guess: first unknown cell of the line.
  let cell = -1;
  for (let i = 0; i < len; i++) {
    const c = isRow ? grid[li * W + i]! : grid[i * W + (li - H)]!;
    if (c === UNKNOWN) { cell = isRow ? li * W + i : i * W + (li - H); break; }
  }
  if (cell < 0) return grid;
  const row = (cell / W) | 0;
  const col = cell % W;
  for (const value of [FILLED, EMPTY]) {
    const next = grid.slice();
    next[cell] = value;
    const solved = search(p, next, nodesLeft, counts, [row, H + col]);
    if (solved) return solved;
    if (nodesLeft.n <= 0 || totalNodes >= MAX_NODES_TOTAL) return null;
  }
  return null;
}

function solvePuzzle(p: Puzzle): Int8Array {
  const grid = new Int8Array(p.width * p.height);
  const counts = new Float64Array(p.width + p.height);
  const nodesLeft = { n: MAX_NODES_PER_PUZZLE };
  puzzleWorkStart = totalWork;
  let solved: Int8Array | null = null;
  try {
    solved = search(p, grid, nodesLeft, counts);
  } catch (e) {
    if (!(e instanceof WorkExhausted)) throw e;
    solved = null;
  }
  if (solved) return solved;
  // Budget spent or unsolvable under the budget: return the propagated
  // partial grid with unknowns written empty (valid format, 0 points).
  const partial = new Int8Array(p.width * p.height);
  puzzleWorkStart = totalWork;
  try {
    propagate(p, partial, counts);
  } catch (e) {
    if (!(e instanceof WorkExhausted)) throw e;
  }
  for (let i = 0; i < partial.length; i++) if (partial[i] === UNKNOWN) partial[i] = EMPTY;
  return partial;
}

function gridText(p: Puzzle, grid: Int8Array): string {
  const out: string[] = [];
  for (let y = 0; y < p.height; y++) {
    let row = '';
    for (let x = 0; x < p.width; x++) row += grid[y * p.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const puzzle = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const grid = solvePuzzle(puzzle);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
}
