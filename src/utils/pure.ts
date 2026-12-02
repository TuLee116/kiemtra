export function remainingMs(deadline: number, offset: number, now: number): number {
  return Math.max(0, deadline - (now + offset));
}

export function answerSyncDelay(remaining: number, spread: number): number {
  if (remaining > 30_000) return Math.min(60_000, remaining - 30_000 + spread);
  return Math.min(3_000 + spread, Math.max(250, remaining - 1_000));
}
