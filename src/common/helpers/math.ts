export const Z_VALUE_95 = 1.96;
export const Z_VALUE_99 = 2.58;

export function calculateZValue(x: number, n: number, p: number) {
  return Math.abs(x - n * p) / Math.sqrt(p * (1 - p) * n);
}

export function calculateEloRatingFromWinRate(winRate: number) {
  return 400 * Math.log10(winRate / (1 - winRate));
}

// Wilson のスコア区間により勝率の信頼区間を計算する。
// Wald 法と異なり、対局数が少ない場合や勝率が 0 や 1 に近い場合も区間が [0, 1] に収まる。
export function calculateWinRateConfidenceInterval(
  zValue: number,
  winRate: number,
  n: number,
): { lower: number; upper: number } {
  const z2 = zValue * zValue;
  const denominator = 1 + z2 / n;
  const center = (winRate + z2 / (2 * n)) / denominator;
  const margin =
    (zValue * Math.sqrt((winRate * (1 - winRate)) / n + z2 / (4 * n * n))) / denominator;
  return {
    // 全敗の下限は 0、全勝の上限は 1 に厳密に一致するため、浮動小数点の誤差を避けて直接返す。
    lower: winRate === 0 ? 0 : center - margin,
    upper: winRate === 1 ? 1 : center + margin,
  };
}

// 重みに比例した確率で要素を 1 つ選択する。
// 有限かつ正の値でない重み (0 以下, NaN, ±Infinity) は 0 として扱う。
// 重みの合計が 0 以下の場合は先頭の要素を返す。
export function selectWeightedRandom<T>(items: T[], getWeight: (item: T) => number): T {
  const weights = items.map((item) => {
    const weight = getWeight(item);
    return Number.isFinite(weight) && weight > 0 ? weight : 0;
  });
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (total <= 0) {
    return items[0];
  }
  let remaining = Math.random() * total;
  for (let i = 0; i < items.length; i++) {
    remaining -= weights[i];
    if (remaining < 0) {
      return items[i];
    }
  }
  return items[items.length - 1];
}
