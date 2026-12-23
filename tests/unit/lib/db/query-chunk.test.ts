import { describe, it, expect } from "vitest";
import { chunk, chunkForQuery, D1_MAX_BOUND_PARAMETERS } from "@/lib/db/query-chunk";

describe("chunk", () => {
  it("returns no chunks for an empty list", () => {
    expect(chunk([], 10)).toEqual([]);
  });

  it("splits a list into fixed-size chunks", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it("never drops or repeats an item", () => {
    const items = Array.from({ length: 250 }, (_, index) => index);

    const flattened = chunk(items, 7).flat();

    expect(flattened).toEqual(items);
  });

  it("treats a non-positive size as one", () => {
    expect(chunk([1, 2, 3], 0)).toEqual([[1], [2], [3]]);
  });
});

describe("chunkForQuery", () => {
  it("keeps every chunk within the D1 bound-parameter limit", () => {
    const items = Array.from({ length: 250 }, (_, index) => `id-${index}`);

    const chunks = chunkForQuery(items);

    expect(chunks.length).toBeGreaterThan(1);
    for (const group of chunks) {
      expect(group.length).toBeLessThanOrEqual(D1_MAX_BOUND_PARAMETERS);
    }
  });

  it("reserves the parameters the query spends on other columns", () => {
    const items = Array.from({ length: 250 }, (_, index) => `id-${index}`);

    const chunks = chunkForQuery(items, 2);

    for (const group of chunks) {
      expect(group.length + 2).toBeLessThanOrEqual(D1_MAX_BOUND_PARAMETERS);
    }
  });

  it("keeps every item exactly once", () => {
    const items = Array.from({ length: 250 }, (_, index) => `id-${index}`);

    const flattened = chunkForQuery(items, 1).flat();

    expect(flattened).toEqual(items);
  });

  it("returns no chunks for an empty list", () => {
    expect(chunkForQuery([])).toEqual([]);
  });
});
