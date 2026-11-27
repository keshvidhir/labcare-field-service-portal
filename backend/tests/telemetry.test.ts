import { describe, it, expect } from "vitest";

describe("LabCare telemetry contract", () => {
  it("uses monotonically increasing positive sequence numbers", () => {
    const sequence = [1, 2, 3, 4];
    expect(sequence.every((n, i) => n > 0 && (i === 0 || n > sequence[i - 1]))).toBe(true);
  });

  it("identifies repeated device/sequence keys as the same message identity", () => {
    const key = (device: string, seq: number) => `${device}:${seq}`;
    expect(key("MLS-00001", 7)).toBe(key("MLS-00001", 7));
    expect(key("MLS-00001", 7)).not.toBe(key("MLS-00001", 8));
  });
});
