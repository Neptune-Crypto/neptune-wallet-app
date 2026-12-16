// A value axis that starts at 0 and counts in round steps (1, 2, 2.5 or 5
// times a power of ten), with its top at the first step at or above the
// tallest bar.
export function niceAxis(tallest: number, intervals = 4): { max: number; ticks: number[] } {
  if (!(tallest > 0)) {
    return { max: 1, ticks: [0, 0.25, 0.5, 0.75, 1] };
  }
  const rough = tallest / intervals;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = power * ([1, 2, 2.5, 5, 10].find((m) => m * power >= rough * (1 - 1e-9)) ?? 10);
  const count = Math.ceil(tallest / step - 1e-9);
  const ticks = Array.from({ length: count + 1 }, (_, i) => Number((i * step).toPrecision(12)));
  return { max: ticks[count], ticks };
}

const short = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2, useGrouping: false });

// 2500 as "2.5k", 2000 as "2k", never "2.0k".
export function formatAxisTick(value: number): string {
  if (value >= 1_000_000) {
    return `${short.format(value / 1_000_000)}m`;
  }
  if (value >= 1000) {
    return `${short.format(value / 1000)}k`;
  }
  return short.format(value);
}
