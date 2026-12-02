[![Bounty](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/dian566/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/dian566/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# Nonogram Solver — BP-guided DFS

Entry for [Build the best nonogram solver, 2 December 2026](https://make.fun/bounty/nonogram-solver-01-run-20261202) — $150 prize pool, 50 paid places.

`main.ts` solves all 10 nonograms of a set in one run (Node 22, no install, deterministic, work-budgeted — never clock-budgeted). These puzzles are planted random grids that line solving alone cannot finish, so the solver searches:

- **Exact line propagation** — forward/backward DP over each line's placements, iterated to a fixed point with dirty-line queues and a trail of assignments, so backtracking only undoes what changed.
- **Belief propagation** — loopy BP over the row/column line factors. Each line sends per-cell messages from a weighted placement DP; a cell's own incoming message is divided out of its outgoing message, so beliefs cannot self-reinforce (without that correction BP diverges to confidently-wrong beliefs on these dense puzzles).
- **Trail-based DFS** — branches on the most-certain unknown cell in BP order (likeliest value first), with incremental propagation after each decision and chronological backtracking on contradiction. Fully-assigned lines are verified against their clue as they close.

## Practice set score

| | Score |
|---|---|
| This entry | **1,000,000** (10/10 puzzles solved) |
| House baseline (line-guess 1.0.0) | line solving + 100 shallow guesses; leaves these puzzles unsolved |

Runtime ~15 s for the whole practice set on one CPU (limit 60 s). Two runs on the same set write byte-identical outputs.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/puzzle.txt`, writes `/output/<id>/solution.txt` for every instance (`#` filled, `.` empty, one line per row).

## Layout

- `main.ts` — the whole solver: line DP, belief propagation, trail-based DFS, driver
