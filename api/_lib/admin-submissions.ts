import { QueueClient } from '@vercel/queue';
import { prisma } from './prisma-db.js';

export const adminSubmissionTopic = 'exam-admin-submissions';
export const adminSubmissionQueue = new QueueClient({ region: process.env.VERCEL_REGION || 'iad1' });

export type AdminSubmissionBatch = { id: string; total: number; finalized: number; completed: boolean };

const onVercel = () => Boolean(process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_QUEUE_BASE_URL
  || process.env.VERCEL_ENV === 'production' || process.env.VERCEL_ENV === 'preview');

/** Non-Vercel hosts (Railway): process the batch in-process after the same 13s delay, retrying until done. */
function scheduleLocalProcessing(batchId: string, attempt = 0) {
  const delayMs = attempt === 0 ? 13_000 : 5_000;
  setTimeout(async () => {
    try {
      const batch = await processAdminSubmissionBatch(batchId);
      if (batch && !batch.completed && attempt < 60) scheduleLocalProcessing(batchId, attempt + 1);
    } catch (error) {
      console.error('admin-submission batch', batchId, (error as Error)?.message);
      if (attempt < 60) scheduleLocalProcessing(batchId, attempt + 1);
    }
  }, delayMs).unref();
}

export async function requestAdminSubmissionBatch(id: string): Promise<AdminSubmissionBatch | null> {
  const result = await prisma.$transaction(async (tx) => {
    const [{ batch }] = await tx.$queryRaw<{ batch: AdminSubmissionBatch | null }[]>`
      select request_admin_submission_batch(${id}::uuid) as batch
    `;
    if (batch && onVercel()) {
      // Commit the markers only after the delayed queue message is accepted.
      await adminSubmissionQueue.send(adminSubmissionTopic, { batchId: batch.id }, {
        delaySeconds: 13,
        idempotencyKey: batch.id,
      });
    }
    return batch;
  }, { timeout: 9_000 });
  if (result && !result.completed && !onVercel()) scheduleLocalProcessing(result.id);
  return result;
}

export async function processAdminSubmissionBatch(id: string | null): Promise<AdminSubmissionBatch | null> {
  const [{ batch }] = await prisma.$queryRaw<{ batch: AdminSubmissionBatch | null }[]>`
    select process_admin_submission_batch(${id}::uuid) as batch
  `;
  return batch;
}
