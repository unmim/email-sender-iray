import { describe, expect, it } from "vitest";
import { parsePerfArgs, PerfUsageError, USAGE_TEXT } from "../../../performance/lib/args.ts";

describe("parsePerfArgs", () => {
  it("parses boolean flags", () => {
    const args = parsePerfArgs(["--update-baseline", "--strict", "--json"]);
    expect(args.updateBaseline).toBe(true);
    expect(args.strict).toBe(true);
    expect(args.json).toBe(true);
    expect(args.help).toBe(false);
  });

  it("parses value flags", () => {
    const args = parsePerfArgs(["--scenario=A,B", "--url=http://localhost:3000"]);
    expect(args.scenarios).toEqual(["A", "B"]);
    expect(args.url).toBe("http://localhost:3000");
  });

  it("trims scenario keys and drops empty entries", () => {
    const args = parsePerfArgs(["--scenario= A , B ,,"]);
    expect(args.scenarios).toEqual(["A", "B"]);
  });

  it("rejects unknown options", () => {
    expect(() => parsePerfArgs(["--explode"])).toThrow(PerfUsageError);
  });

  it("rejects value flags without a value", () => {
    expect(() => parsePerfArgs(["--scenario"])).toThrow(PerfUsageError);
    expect(() => parsePerfArgs(["--scenario="])).toThrow(PerfUsageError);
  });

  it("rejects values on boolean flags", () => {
    expect(() => parsePerfArgs(["--strict=yes"])).toThrow(PerfUsageError);
  });

  it("defaults to config-driven scenario selection and managed mode", () => {
    const args = parsePerfArgs([]);
    expect(args.scenarios).toBeNull();
    expect(args.url).toBeNull();
    expect(args.updateBaseline).toBe(false);
    expect(args.noBuild).toBe(false);
  });

  it("exposes usage text for --help", () => {
    expect(USAGE_TEXT).toContain("--scenario");
    expect(USAGE_TEXT).toContain("Exit codes");
  });
});
