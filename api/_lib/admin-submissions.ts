import { QueueClient } from '@vercel/queue';
import { prisma } from './prisma-db.js';

export const adminSubmissionTopic = 'exam-admin-submissions';
export const adminSubmissionQueue = new QueueClient();

export type AdminSubmissionBatch = { id: string; total: number; finalized: number; completed: boolean };

export async function requestAdminSubmissionBatch(id: string): Promise<AdminSubmissionBatch | null> {
  return prisma.$transaction(async (tx) => {
    const [{ batch }] = await tx.$queryRaw<{ batch: AdminSubmissionBatch | null }[]>`
      select request_admin_submission_batch(${id}::uuid) as batch
    `;
    if (batch && (process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_QUEUE_BASE_URL
      || process.env.VERCEL_ENV === 'production' || process.env.VERCEL_ENV === 'preview')) {
      // Commit the markers only after the delayed queue message is accepted.
      await adminSubmissionQueue.send(adminSubmissionTopic, { batchId: batch.id }, {
        delaySeconds: 13,
        idempotencyKey: batch.id,
      });
    }
    return batch;
  }, { timeout: 9_000 });
}

export async function processAdminSubmissionBatch(id: string | null): Promise<AdminSubmissionBatch | null> {
  const [{ batch }] = await prisma.$queryRaw<{ batch: AdminSubmissionBatch | null }[]>`
    select process_admin_submission_batch(${id}::uuid) as batch
  `;
  return batch;
}
