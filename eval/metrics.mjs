/** Rank (1-based) of the first expected path in `got`, or null if absent. */
export const firstHit = (got, expect) => {
  const i = got.findIndex((p) => expect.includes(p));
  return i < 0 ? null : i + 1;
};

/** Recall@k (any expected path in top k), MRR, and per-question ranks. */
export function score(results, golden, ks = [1, 3, 5]) {
  const ranks = golden.map((g, i) => firstHit(results[i].paths, g.expect));
  const n = golden.length;
  const recall = Object.fromEntries(ks.map((k) => [k, ranks.filter((r) => r !== null && r <= k).length / n]));
  const mrr = ranks.reduce((s, r) => s + (r ? 1 / r : 0), 0) / n;
  return { recall, mrr, ranks };
}
