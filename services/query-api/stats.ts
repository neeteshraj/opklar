/** Upper tail of the standard normal (Numerical Recipes erfc, relative error < 1.2e-7). */
function normalTail(z: number): number {
  const x = Math.abs(z) / Math.SQRT2
  const t = 1 / (1 + x / 2)
  const c = [-1.26551223, 1.00002368, 0.37409196, 0.09678418, -0.18628806, 0.27886807, -1.13520398, 1.48851587, -0.82215223, 0.17087277]
  const poly = c.reduceRight((acc, k) => acc * t + k, 0)
  const tail = (t * Math.exp(-x * x + poly)) / 2
  return z >= 0 ? tail : 1 - tail
}

/** P(X > x) for a chi-squared variable with an integer number of degrees of freedom. */
export function chiSquaredTail(x: number, df: number): number {
  if (x <= 0) return 1
  let term = df % 2 ? Math.sqrt((2 * x) / Math.PI) * Math.exp(-x / 2) : Math.exp(-x / 2)
  let sum = df % 2 ? 2 * normalTail(Math.sqrt(x)) : term
  for (let k = df % 2 ? 3 : 4; k <= df; k += 2) {
    if (df % 2) {
      sum += term
      term *= x / k
    } else {
      term *= x / (k - 2)
      sum += term
    }
  }
  return Math.min(1, sum)
}

export type Arm = { visitors: number; conversions: number }

/** Two-proportion comparison: pooled chi-squared test (1 df), Wald 95% interval on the absolute difference. */
export function compare(control: Arm, treatment: Arm) {
  if (control.visitors === 0 || treatment.visitors === 0) return null
  const [n1, n2] = [control.visitors, treatment.visitors]
  const [p1, p2] = [control.conversions / n1, treatment.conversions / n2]
  const pooled = (control.conversions + treatment.conversions) / (n1 + n2)
  const variance = pooled * (1 - pooled) * (1 / n1 + 1 / n2)
  const margin = 1.959964 * Math.sqrt((p1 * (1 - p1)) / n1 + (p2 * (1 - p2)) / n2)
  const p_value = variance === 0 ? 1 : chiSquaredTail((p2 - p1) ** 2 / variance, 1)
  return {
    absolute_difference: p2 - p1,
    confidence_interval_95: [p2 - p1 - margin, p2 - p1 + margin] as [number, number],
    relative_lift: p1 === 0 ? null : (p2 - p1) / p1,
    p_value,
    significant: p_value < 0.05,
  }
}

/** Sample ratio mismatch: does the observed traffic split fit the configured weights? */
export function sampleRatio(observed: Map<string, number>, weights: Map<string, number>) {
  const total = [...observed.values()].reduce((a, b) => a + b, 0)
  const weightSum = [...weights.values()].reduce((a, b) => a + b, 0)
  if (total === 0 || weights.size < 2) return { p_value: 1, mismatch: false }
  let chi2 = 0
  for (const [variant, weight] of weights) {
    const expected = (total * weight) / weightSum
    chi2 += ((observed.get(variant) ?? 0) - expected) ** 2 / expected
  }
  const p_value = chiSquaredTail(chi2, weights.size - 1)
  // The usual SRM threshold: strict, because this is checked over and over.
  return { p_value, mismatch: p_value < 0.001 }
}
