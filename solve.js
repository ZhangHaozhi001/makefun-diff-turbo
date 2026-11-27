// makefun-diff-turbo: a faster drop-in replacement for makefun-diff 1.0.0 (make.fun's own line diff),
// written for make.fun's diff-speed-01-run-20261126 bounty. run(input) returns, for every input
// { old, new }, exactly the patch string makefun-diff 1.0.0 returns — same line rule, same edit
// script, same patch grammar — computed with a leaner engine:
//
//   * Lines are scanned once into spans of the original texts and interned to small integer ids
//     (keyed on the line's own string, hashed natively by the engine), so the search only ever
//     compares integers, never strings.
//   * The Myers greedy search keeps, per edit count d, one Int32Array of furthest-reaching x per
//     diagonal (the classic V array) instead of a linked list of path objects per diagonal. The
//     tie-break is makefun-diff's own: the candidate reaching further into the old text wins, and
//     the deletion when both reach the same point; no diagonal is pruned, no move passes either
//     text's end, and every snake is followed as far as it goes. The first path to reach both ends
//     wins, exactly as the reference's search defines it.
//   * The winning path is recovered by walking the stored V rows backwards, re-applying the same
//     candidate comparison at each step, so the edit script is the reference's own, run for run.
//
// The patch assembly (change runs, hunks with 3 lines of context, the "%" marker for a line that
// ends its text without a newline) follows the same written rule as makefun-diff 1.0.0.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

// ---------------------------------------------------------------- line scanning + interning

/**
 * A text's lines as spans, with each distinct line (same code units, "\n" included) interned to
 * one integer id shared across the case's two texts, so the search compares only integers.
 * Interning keys on the line's own string slice and lets the engine's native string hash do the
 * hashing — measurably faster than hashing code unit by code unit in JS.
 */
function scanLines(text, intern) {
  const starts = [];
  const ends = [];
  const ids = [];
  const n = text.length;
  let pos = 0;
  while (pos < n) {
    const nl = text.indexOf('\n', pos);
    const end = nl === -1 ? n : nl + 1;
    starts.push(pos);
    ends.push(end);
    ids.push(intern(text.slice(pos, end)));
    pos = end;
  }
  return { text, starts, ends, ids: Int32Array.from(ids), count: ids.length };
}

// ---------------------------------------------------------------- Myers's search (V trace + backtrack)

/**
 * The edit runs of aIds[aOff, aOff+aLen) into bIds[bOff, bOff+bLen): [{ kind, count }] in order,
 * by the reference's rule: furthest-reaching greedy search, deletion wins a tie, first path to
 * reach both ends. Positions x/y are counts of consumed lines of the two segments.
 */
function editRuns(aIds, aOff, aLen, bIds, bOff, bLen) {
  if (aLen === 0 && bLen === 0) return [];
  const trace = [];
  // d = 0: the initial snake from (0, 0). Row d stores x at index k + d + 2, -1 for no path.
  const v0 = new Int32Array(5).fill(-1);
  let x = 0;
  while (x < aLen && x < bLen && aIds[aOff + x] === bIds[bOff + x]) x++;
  v0[2] = x;
  trace.push(v0);
  if (x >= aLen && x >= bLen) return x > 0 ? [{ kind: KEEP, count: x }] : [];

  let foundD = -1;
  let foundK = 0;
  let prev = v0;
  for (let d = 1; d <= aLen + bLen; d++) {
    const cur = new Int32Array(2 * d + 5).fill(-1);
    // Diagonal k sits at index k + d + 2 in row d; in row d - 1 the deletion's diagonal k - 1
    // sits two slots left of that and the insertion's diagonal k + 1 in the same slot.
    for (let k = -d, i = 2; k <= d; k += 2, i += 2) {
      const remX = prev[i - 2];
      const addX = prev[i];
      const canRemove = remX >= 0 && remX < aLen;
      const canAdd = addX >= 0 && addX - (k + 1) < bLen;
      if (!canRemove && !canAdd) continue;
      // The reference compares the candidates' old positions after the move: the deletion's is
      // remX, the insertion's is addX - 1 (both on the "last consumed old line" scale); the
      // deletion wins a tie.
      let nx;
      if ((canRemove ? remX : -2) >= (canAdd ? addX - 1 : -2)) nx = remX + 1;
      else nx = addX;
      let ny = nx - k;
      while (nx < aLen && ny < bLen && aIds[aOff + nx] === bIds[bOff + ny]) {
        nx++;
        ny++;
      }
      cur[i] = nx;
      if (nx >= aLen && ny >= bLen) {
        foundD = d;
        foundK = k;
        break;
      }
    }
    trace.push(cur);
    if (foundD >= 0) break;
    prev = cur;
  }
  if (foundD < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Walk the trace backwards from the winning (foundD, foundK), re-applying the same comparison
  // at each step to learn which move the forward search took, then reverse into runs.
  const ops = []; // flat [kind, count] pairs, in reverse order
  let cx = trace[foundD][foundK + foundD + 2];
  let ck = foundK;
  for (let d = foundD; d >= 1; d--) {
    const p = trace[d - 1];
    const remX = p[ck + d];
    const addX = p[ck + d + 2];
    const canRemove = remX >= 0 && remX < aLen;
    const canAdd = addX >= 0 && addX - (ck + 1) < bLen;
    let xMove;
    let editKind;
    let prevX;
    let prevK;
    if ((canRemove ? remX : -2) >= (canAdd ? addX - 1 : -2)) {
      xMove = remX + 1;
      editKind = DELETE;
      prevX = remX;
      prevK = ck - 1;
    } else {
      xMove = addX;
      editKind = INSERT;
      prevX = addX;
      prevK = ck + 1;
    }
    const snake = cx - xMove;
    if (snake > 0) ops.push(KEEP, snake);
    ops.push(editKind, 1);
    cx = prevX;
    ck = prevK;
  }
  if (cx > 0) ops.push(KEEP, cx);
  const runs = [];
  for (let i = ops.length - 2; i >= 0; i -= 2) {
    const kind = ops[i];
    const count = ops[i + 1];
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  }
  return runs;
}

// ---------------------------------------------------------------- the patch

/** A line as the patch writes it: its op, the line, and "%" on its own line when it had no "\n". */
function written(out, op, side, idx) {
  const s = side.starts[idx];
  const e = side.ends[idx];
  const line = side.text.slice(s, e);
  if (e > s && side.text.charCodeAt(e - 1) === 10) out.push(`${op}${line}`);
  else out.push(`${op}${line}\n%\n`);
}

/** makefun-diff 1.0.0's answer for one case's input, computed faster. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const internMap = new Map();
  const intern = (line) => {
    let id = internMap.get(line);
    if (id === undefined) {
      id = internMap.size;
      internMap.set(line, id);
    }
    return id;
  };
  const a = scanLines(input.old, intern);
  const b = scanLines(input.new, intern);
  const aIds = a.ids;
  const bIds = b.ids;
  const n = a.count;
  const m = b.count;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  const mid = editRuns(aIds, prefix, n - prefix - suffix, bIds, prefix, m - prefix - suffix);
  for (let i = 0; i < mid.length; i++) runs.push(mid[i]);
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prevC = h === undefined ? undefined : h[h.length - 1];
    if (prevC !== undefined && c.o - (prevC.o + prevC.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) written(out, KEEP, a, at);
      for (let i = 0; i < c.dels; i++) written(out, DELETE, a, c.o + i);
      for (let i = 0; i < c.ins; i++) written(out, INSERT, b, c.p + i);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) written(out, KEEP, a, at);
  }
  return out.join('');
}
