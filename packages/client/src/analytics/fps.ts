/** Average FPS and the "slow moments" FPS (10% of frames were slower than fps_p10), as whole numbers. */
export function fpsStats(frameMs: readonly number[]): { fpsAvg: number; fpsP10: number } {
  if (frameMs.length === 0) return { fpsAvg: 0, fpsP10: 0 };
  const sorted = [...frameMs].sort((a, b) => a - b);
  const total = sorted.reduce((a, b) => a + b, 0);
  const slow = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))]!;
  const fps = (ms: number) => (ms > 0 ? Math.round(1000 / ms) : 0);
  return { fpsAvg: fps(total / sorted.length), fpsP10: fps(slow) };
}
