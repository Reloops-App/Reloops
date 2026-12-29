import { describe, expect, it } from "vitest";
import { formatBytes } from "@/lib/formatBytes";

describe("workspace storage byte formatting", () => {
  it("carries rounded values to the next unit", () => {
    expect(formatBytes(1048575)).toBe("1 MB");
    expect(formatBytes(1073741000)).toBe("1 GB");
    expect(formatBytes(1073741823)).toBe("1 GB");
    expect(formatBytes(1024 ** 4 - 1)).toBe("1 TB");
  });

  it("keeps ordinary values and the sides of a boundary", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1)).toBe("1 B");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(1048570)).toBe("1023.99 KB");
    expect(formatBytes(1048576)).toBe("1 MB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(2 * 1024 ** 4)).toBe("2 TB");
  });

  it("uses bytes below one and preserves negative input behavior", () => {
    expect(formatBytes(0.5)).toBe("0.5 B");
    expect(formatBytes(-1)).toBe("NaN undefined");
  });
});
