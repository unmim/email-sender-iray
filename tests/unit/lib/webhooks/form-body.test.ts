import { describe, it, expect } from "vitest";
import { parseFormBody } from "@/lib/webhooks/form-body";

describe("parseFormBody", () => {
  it("decodes a percent-encoded value", () => {
    expect(parseFormBody("mandrill_events=%5B%7B%22event%22%3A%22open%22%7D%5D")).toEqual([
      ["mandrill_events", '[{"event":"open"}]'],
    ]);
  });

  it("decodes a plus as a space", () => {
    expect(parseFormBody("greeting=hello+world")).toEqual([["greeting", "hello world"]]);
  });

  it("keeps every pair in order", () => {
    expect(parseFormBody("a=1&b=2&c=3")).toEqual([
      ["a", "1"],
      ["b", "2"],
      ["c", "3"],
    ]);
  });

  it("returns an empty value for a key without a value", () => {
    expect(parseFormBody("token")).toEqual([["token", ""]]);
  });

  it("keeps an undecodable value verbatim", () => {
    expect(parseFormBody("bad=%E0%A4%A")).toEqual([["bad", "%E0%A4%A"]]);
  });

  it("returns nothing for an empty body", () => {
    expect(parseFormBody("")).toEqual([]);
  });
});
