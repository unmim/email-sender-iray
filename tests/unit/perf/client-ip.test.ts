import { describe, expect, it } from "vitest";
import { createClientIpAllocator } from "../../../performance/lib/client-ip.ts";

function octetsOf(address: string): number[] {
  return address.split(".").map((octet) => Number.parseInt(octet, 10));
}

describe("createClientIpAllocator", () => {
  it("hands out a distinct address per call", () => {
    const nextIp = createClientIpAllocator(1000);

    const addresses = [nextIp(), nextIp(), nextIp()];

    expect(new Set(addresses).size).toBe(3);
  });

  it("draws every address from the RFC 1918 range the abuse guard can key on", () => {
    const nextIp = createClientIpAllocator(1000);

    for (let index = 0; index < 300; index += 1) {
      const octets = octetsOf(nextIp());

      expect(octets).toHaveLength(4);
      expect(octets[0]).toBe(10);
      for (const octet of octets) {
        expect(Number.isInteger(octet)).toBe(true);
        expect(octet).toBeGreaterThanOrEqual(0);
        expect(octet).toBeLessThanOrEqual(255);
      }
    }
  });

  it("gives a later run different addresses, so it does not re-use a rate-limit bucket", () => {
    const firstRun = createClientIpAllocator(1000);
    const secondRun = createClientIpAllocator(1400);

    const firstAddresses = [firstRun(), firstRun(), firstRun()];
    const secondAddresses = [secondRun(), secondRun(), secondRun()];

    for (const address of secondAddresses) {
      expect(firstAddresses).not.toContain(address);
    }
  });

  it("is deterministic for the same seed", () => {
    const first = createClientIpAllocator(1000);
    const second = createClientIpAllocator(1000);

    expect(first()).toBe(second());
    expect(first()).toBe(second());
  });

  it("does not repeat an address within a single run's worth of scenarios", () => {
    const nextIp = createClientIpAllocator(1000);

    const addresses = new Set<string>();
    for (let index = 0; index < 1000; index += 1) {
      addresses.add(nextIp());
    }

    expect(addresses.size).toBe(1000);
  });
});
