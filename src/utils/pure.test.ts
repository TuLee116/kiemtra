import { describe, expect, it } from 'vitest';
import { answerSyncDelay } from './pure';

describe('answerSyncDelay', () => {
  it('uses a one-minute interval during the exam', () => {
    expect(answerSyncDelay(180_000, 1_000)).toBe(60_000);
  });

  it('brings the next save into the last 30 seconds and spreads candidates out', () => {
    expect(answerSyncDelay(42_000, 1_000)).toBe(13_000);
    expect(answerSyncDelay(42_000, 4_000)).toBe(16_000);
  });

  it('repeats early saves in the final window and keeps time for transmission', () => {
    expect(answerSyncDelay(20_000, 2_000)).toBe(5_000);
    expect(answerSyncDelay(2_000, 2_000)).toBe(1_000);
  });
});
