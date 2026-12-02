import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestAdminSubmissionBatch } from './admin-submissions.js';

const mocks = vi.hoisted(() => ({
  batch: vi.fn(),
  send: vi.fn(),
  commit: vi.fn(),
}));

vi.mock('@vercel/queue', () => ({
  QueueClient: class { send = mocks.send; },
}));
vi.mock('./prisma-db.js', () => ({
  prisma: {
    async $transaction<T>(operation: (tx: { $queryRaw: typeof mocks.batch }) => Promise<T>) {
      const result = await operation({ $queryRaw: mocks.batch });
      mocks.commit();
      return result;
    },
  },
}));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

const batch = { id: '1b146760-b48f-4c02-b73f-3f791bfd646a', total: 2, finalized: 0, completed: false };

describe('requestAdminSubmissionBatch', () => {
  it('waits for delayed queue delivery to be registered before committing', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    mocks.batch.mockResolvedValue([{ batch }]);
    mocks.send.mockImplementation(async () => { expect(mocks.commit).not.toHaveBeenCalled(); });

    await expect(requestAdminSubmissionBatch(batch.id)).resolves.toEqual(batch);
    expect(mocks.send).toHaveBeenCalledWith('exam-admin-submissions', { batchId: batch.id }, {
      delaySeconds: 13,
      idempotencyKey: batch.id,
    });
    expect(mocks.commit).toHaveBeenCalledOnce();
  });

  it('propagates publish errors so the batch and attempt markers can roll back', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    mocks.batch.mockResolvedValue([{ batch }]);
    mocks.send.mockRejectedValue(new Error('queue unavailable'));

    await expect(requestAdminSubmissionBatch(batch.id)).rejects.toThrow('queue unavailable');
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it('avoids publishing when there are no attempts to close', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    mocks.batch.mockResolvedValue([{ batch: null }]);

    await expect(requestAdminSubmissionBatch(batch.id)).resolves.toBeNull();
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
