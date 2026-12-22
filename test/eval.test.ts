import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module
import { firstHit, score } from "../eval/metrics.mjs";

describe("eval metrics", () => {
  it("firstHit finds the first expected path", () => {
    expect(firstHit(["a", "b", "c"], ["c", "b"])).toBe(2);
    expect(firstHit(["a"], ["z"])).toBeNull();
  });
  it("recall@k and MRR", () => {
    const golden = [{ expect: ["a"] }, { expect: ["x"] }, { expect: ["c"] }, { expect: ["q"] }];
    const results = [{ paths: ["a", "b"] }, { paths: ["b", "x"] }, { paths: ["1", "2", "3", "4", "5", "c"] }, { paths: [] }];
    const s = score(results, golden);
    expect(s.recall[1]).toBe(0.25);
    expect(s.recall[5]).toBe(0.5);
    expect(s.mrr).toBeCloseTo((1 + 0.5 + 1 / 6) / 4);
    expect(s.ranks).toEqual([1, 2, 6, null]);
  });
});
