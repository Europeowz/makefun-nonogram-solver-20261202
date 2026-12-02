# Nonogram solver — BUILD.md

Competition: nonogram-solver-01-run-20261202 ($150 over 50 places, deadline 2026-12-04T12:00Z).
Entry: `main.ts` (Node 22, built-in modules only), MIT LICENSE, `.makefun/owner.json`.

## Approach

Exact line solving by dynamic programming, propagated to a fixed point,
plus deterministic depth-first search:

- **Line solver** (`solveLine`): forward/backward feasibility DP over each
  row/column. For every unknown cell it decides whether some completion of
  the line fills it, empties it, or both; cells forced one way in every
  completion are fixed. Also counts the line's completions (capped at 1e9,
  exact below the cap) for the branching heuristic. Verified against
  brute-force enumeration on 3000 random small lines (ok / forced /
  count all match) and the completion enumerator on 2000 cases.
- **Propagation** (`propagate`): worklist over rows/columns; a line that
  forces cells re-queues the crossing lines. Incremental after a
  single-cell guess (only the guessed cell's row and column start on the
  worklist — the parent already reached a fixed point).
- **Search** (`search`): branch on the most constrained line (fewest
  completions). When it has at most 16 completions, try each completion
  (fixing the whole line at once); otherwise guess one cell of that line
  (filled first, then empty). Completion counts are copied per search
  node: a failed subtree's counts describe its own grid, and reusing
  them would make the search branch on a line whose true count exceeds
  the enumeration cap and silently prune the solution (found and fixed
  2026-12-02: before the fix, i007/i009 exhausted their trees in a few
  hundred nodes without finding the planted solution).
- **Budgets** are work counts, never wall time, so two executions write
  identical bytes: at most 5000 search nodes and 50000 line solves per
  puzzle, 200000 line solves for the whole set.

## Practice results (kit scorer, practice set)

| instance | size | result |
|----------|------|--------|
| i001 | 22x17 | solved |
| i002 | 23x20 | solved |
| i003 | 30x24 | solved |
| i004 | 26x21 | solved |
| i005 | 44x43 | unsolved (budget spent) |
| i006 | 49x40 | solved |
| i007 | 61x66 | unsolved (budget spent) |
| i008 | 60x67 | unsolved (budget spent) |
| i009 | 65x69 | unsolved (budget spent) |
| i010 | 65x68 | unsolved (budget spent) |

Score **500,000** (passed 10/10, answered 10/10), total wall ~10.5 s
locally — well inside the 60 s budget. House baseline line-guess 1.0.0
scores **200,000** on the same practice set, so this entry beats it.

## Known limitation

The 40–70 sized puzzles have huge search trees; the current
branching (most-constrained line, filled-first) does not crack them
inside the work budget. The scored set is a fresh draw, so the same
mix is expected: small/medium puzzles solved, large ones likely not.
Improvement ideas for a later round: probing (trial both values of a
cell with a shallow propagation to force cells), value ordering by
completion share, and a larger work budget if the runtime allows.
