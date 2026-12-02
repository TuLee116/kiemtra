import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { adminOk, begin, fail, ip, limited } from '../_lib/server.js';
import { processAdminSubmissionBatch, requestAdminSubmissionBatch } from '../_lib/admin-submissions.js';

const ConfirmSubmission = z.object({ confirm: z.literal(true) });

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const rid = begin(req, res);
  if (!rid) return;
  try {
    if (req.method !== 'POST' && req.method !== 'PUT') {
      res.setHeader('Allow', 'POST, PUT');
      return res.status(405).json({ error: 'Phương thức không hợp lệ.' });
    }
    if (!await adminOk(req)) return res.status(401).json({ error: 'Chưa xác thực.' });
    if (req.method === 'PUT') return res.json({ batch: await processAdminSubmissionBatch(null) });
    if (!ConfirmSubmission.safeParse(req.body).success)
      return res.status(400).json({ error: 'Cần xác nhận trước khi chốt nộp bài.' });
    if (await limited('admin-submit-in-progress:' + ip(req), 6, 60))
      return res.status(429).json({ error: 'Quá nhiều yêu cầu. Vui lòng thử lại sau.' });

    const batch = await requestAdminSubmissionBatch(rid);
    return res.status(batch ? 202 : 200).json({ batch });
  } catch (error) {
    return fail(res, rid, error);
  }
}
