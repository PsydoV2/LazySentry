// Tiny SVG path builders for the fleet trend charts (docs/CONCEPT.md 2.2) —
// deliberately no charting library for a sparkline and two area charts.

/**
 * One closed SVG path per series, stacked bottom-to-top in series order.
 * `max` sets the value at the top edge (pass the chart's rounded axis
 * maximum so gridlines and areas share one scale); it defaults to the
 * highest stacked total.
 */
export function stackedAreaPaths(
  series: number[][],
  width: number,
  height: number,
  max?: number,
): string[] {
  const n = series[0]?.length ?? 0;
  if (n === 0) return series.map(() => '');

  const totals = Array.from({ length: n }, (_, i) =>
    series.reduce((sum, values) => sum + (values[i] ?? 0), 0),
  );
  const top = Math.max(1, max ?? Math.max(...totals));
  const stepX = n > 1 ? width / (n - 1) : 0;
  const cumulative = new Array(n).fill(0);

  return series.map((values) => {
    const upper: [number, number][] = [];
    const lower: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const x = i * stepX;
      lower.push([x, height - (cumulative[i]! / top) * height]);
      cumulative[i] += values[i] ?? 0;
      upper.push([x, height - (cumulative[i]! / top) * height]);
    }
    const upperPath = upper.map(([x, y]) => `${x},${y}`).join(' L ');
    const lowerPath = lower
      .slice()
      .reverse()
      .map(([x, y]) => `${x},${y}`)
      .join(' L ');
    return `M ${upperPath} L ${lowerPath} Z`;
  });
}

function sparklinePoints(values: number[], width: number, height: number): [number, number][] {
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const range = max - min || 1;
  const stepX = values.length > 1 ? width / (values.length - 1) : 0;
  // 1px inset top and bottom so a 2px stroke at the extremes isn't clipped.
  return values.map((value, i) => [i * stepX, 1 + (height - 2) * (1 - (value - min) / range)]);
}

/** SVG path `d` for a single unstacked line (the dashboard sparkline). */
export function sparklinePath(values: number[], width: number, height: number): string {
  if (values.length === 0) return '';
  return 'M ' + sparklinePoints(values, width, height).map(([x, y]) => `${x},${y}`).join(' L ');
}

/** Same line closed down to the baseline, for the sparkline's soft wash. */
export function sparklineAreaPath(values: number[], width: number, height: number): string {
  if (values.length === 0) return '';
  const points = sparklinePoints(values, width, height);
  const last = points[points.length - 1]!;
  return `M 0,${height} L ${points.map(([x, y]) => `${x},${y}`).join(' L ')} L ${last[0]},${height} Z`;
}

/**
 * A rounded axis maximum and evenly spaced ticks from 0 — 1/2/5 steps, at
 * most ~4 intervals, whole numbers only (these are counts).
 */
export function niceTicks(max: number): number[] {
  if (max <= 0) return [0, 1];
  if (max <= 4) return Array.from({ length: Math.ceil(max) + 1 }, (_, i) => i);
  const rough = max / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= rough) ?? rough;
  const top = Math.ceil(max / step) * step;
  return Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
}
