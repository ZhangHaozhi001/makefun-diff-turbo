[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/ZhangHaozhi001/makefun-diff-turbo/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/ZhangHaozhi001/makefun-diff-turbo/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

# makefun-diff-turbo — a faster drop-in for makefun-diff 1.0.0

An entry for make.fun's **diff-speed-01-run-20261126** bounty: diff two texts
faster than make.fun's own `makefun-diff` 1.0.0 while returning its exact
patch on every case.

`main.ts` (the house driver, Node 22, built-in modules only) reads every case
from `/input/cases.json`, answers each one alone with `run(input)` from
`solve.js`, and writes `/output/answers.json`. `solve.js` is the entry: a
dependency-free ES module whose `run({ old, new })` returns makefun-diff
1.0.0's patch string — same line rule (cut after every `\n`, a `\r` belongs to
its line, a last line without `\n` is a line), same edit script, same patch
grammar (header, hunks with 3 kept lines of context, `%` after a line that
ends its text without a newline).

## How it works

The reference spends its time on linked lists of path objects — one per
diagonal per edit count — and on string comparisons. This implementation
keeps the semantics and replaces the machinery:

- **Integer lines.** Each text is scanned once into line spans and every
  distinct line is interned to a small integer id (keyed on the line's own
  string, hashed natively by the engine). The search only ever compares
  integers.
- **V-array Myers.** The greedy furthest-reaching search stores, per edit
  count `d`, one `Int32Array` of furthest-reaching `x` per diagonal instead
  of path objects. The tie-break is makefun-diff's own: the candidate
  reaching further into the old text wins, the deletion on a tie; no diagonal
  is pruned, no move passes either text's end, and every run of equal lines
  (snake) is followed as far as it goes. The first path to reach both ends is
  the script — the same definition the reference implements.
- **Backtracking.** The winning path is recovered by walking the stored V
  rows backwards, re-applying the same candidate comparison at each step, so
  the edit script matches the reference's run for run.

## Local result

On the kit's practice set (4 cases, 20k–32k lines per text), answers are
byte-identical to the house baseline's, and the diff core runs about **3.1×
faster** (best-of runs, Node 24, this machine):

| | makefun-diff 1.0.0 | this entry |
| --- | --- | --- |
| diff core, 4 practice cases | ≈ 1693 ms | ≈ 538 ms |
| whole program (`node main.ts`), CPU | ≈ 2.4 s | ≈ 1.3 s |

Correctness was checked against the reference implementation on the practice
set (including the kit's published expected outputs), on hand-built edge
cases (empty texts, missing final newlines, CRLF mixes, repeated-line runs,
unicode, swaps), and on several thousand randomized small and mutated texts
with heavy line repetition, where the tie-break decides between equally
short scripts.
