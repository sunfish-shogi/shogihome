import {
  calculateWinRateConfidenceInterval,
  selectWeightedRandom,
  Z_VALUE_95,
} from "@/common/helpers/math.js";

describe("helpers/math", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("calculateWinRateConfidenceInterval", () => {
    const half = calculateWinRateConfidenceInterval(Z_VALUE_95, 0.5, 10);
    expect(half.lower).toBeCloseTo(0.2366, 4);
    expect(half.upper).toBeCloseTo(0.7634, 4);
    const biased = calculateWinRateConfidenceInterval(Z_VALUE_95, 0.9, 10);
    expect(biased.lower).toBeCloseTo(0.5958, 4);
    expect(biased.upper).toBeCloseTo(0.9821, 4);
  });

  it("calculateWinRateConfidenceInterval/allWinsOrLosses", () => {
    for (let n = 1; n <= 100; n++) {
      const wins = calculateWinRateConfidenceInterval(Z_VALUE_95, 1, n);
      expect(wins.lower).toBeCloseTo(n / (n + Z_VALUE_95 ** 2), 10);
      expect(wins.upper).toBe(1);
      const losses = calculateWinRateConfidenceInterval(Z_VALUE_95, 0, n);
      expect(losses.lower).toBe(0);
      expect(losses.upper).toBeCloseTo(Z_VALUE_95 ** 2 / (n + Z_VALUE_95 ** 2), 10);
    }
  });

  it("selectWeightedRandom", () => {
    const items = [
      { name: "a", weight: 10 },
      { name: "b", weight: 30 },
      { name: "c", weight: 60 },
    ];
    const getWeight = (item: { weight: number }) => item.weight;
    const random = vi.spyOn(Math, "random");

    random.mockReturnValue(0);
    expect(selectWeightedRandom(items, getWeight).name).toBe("a");
    random.mockReturnValue(0.09);
    expect(selectWeightedRandom(items, getWeight).name).toBe("a");
    random.mockReturnValue(0.1);
    expect(selectWeightedRandom(items, getWeight).name).toBe("b");
    random.mockReturnValue(0.39);
    expect(selectWeightedRandom(items, getWeight).name).toBe("b");
    random.mockReturnValue(0.4);
    expect(selectWeightedRandom(items, getWeight).name).toBe("c");
    random.mockReturnValue(0.999);
    expect(selectWeightedRandom(items, getWeight).name).toBe("c");
  });

  it("selectWeightedRandom/zeroWeight", () => {
    const items = [
      { name: "a", weight: 0 },
      { name: "b", weight: 100 },
    ];
    const random = vi.spyOn(Math, "random");
    random.mockReturnValue(0);
    expect(selectWeightedRandom(items, (item) => item.weight).name).toBe("b");
  });

  it("selectWeightedRandom/totalWeightIsZero", () => {
    const items = [
      { name: "a", weight: 0 },
      { name: "b", weight: 0 },
    ];
    // 重みの合計が 0 の場合は先頭の要素を返す。
    expect(selectWeightedRandom(items, (item) => item.weight).name).toBe("a");
  });

  it("selectWeightedRandom/negativeWeight", () => {
    const items = [
      { name: "a", weight: -10 },
      { name: "b", weight: 10 },
    ];
    const random = vi.spyOn(Math, "random");
    random.mockReturnValue(0);
    // 負の重みは 0 として扱う。
    expect(selectWeightedRandom(items, (item) => item.weight).name).toBe("b");
  });

  it("selectWeightedRandom/nonFiniteWeight", () => {
    const random = vi.spyOn(Math, "random");
    random.mockReturnValue(0.99);
    // NaN や ±Infinity の重みは 0 として扱い、正常な重みのみで選択する。
    expect(
      selectWeightedRandom(
        [
          { name: "a", weight: NaN },
          { name: "b", weight: 100 },
        ],
        (item) => item.weight,
      ).name,
    ).toBe("b");
    expect(
      selectWeightedRandom(
        [
          { name: "a", weight: Infinity },
          { name: "b", weight: 100 },
        ],
        (item) => item.weight,
      ).name,
    ).toBe("b");
    // 全ての重みが非有限の場合は先頭の要素を返す。
    expect(
      selectWeightedRandom(
        [
          { name: "a", weight: NaN },
          { name: "b", weight: Infinity },
        ],
        (item) => item.weight,
      ).name,
    ).toBe("a");
  });
});
