import { z } from 'zod';
import { adminSubmissionQueue, processAdminSubmissionBatch } from '../_lib/admin-submissions.js';

const Message = z.object({ batchId: z.string().uuid() });

export default adminSubmissionQueue.handleNodeCallback(async (payload) => {
  const { batchId } = Message.parse(payload);
  const batch = await processAdminSubmissionBatch(batchId);
  if (batch && !batch.completed) throw new Error('The submission batch is not due yet');
});
