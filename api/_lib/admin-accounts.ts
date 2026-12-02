import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { prisma } from './prisma-db.js';
import { adminSession, clearCookie, cookie, ip, limited, newToken, setCookie, sha256 } from './server.js';
import { hashAdminPassword, verifyAdminPassword } from './admin-password.js';

const Username = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{2,63}$/);
const Password = z.string().min(1).max(200);
const NewPassword = Password.min(12);
const Login = z.object({ username: Username, password: Password });
const Profile = z.object({ username: Username, currentPassword: Password, newPassword: NewPassword.optional() });
const Create = z.object({ username: Username, password: NewPassword });
const Manage = z.object({ id: z.string().uuid(), active: z.boolean().optional(), password: NewPassword.optional() })
  .refine((value) => value.active !== undefined || value.password !== undefined);
const sessionSeconds = 4 * 3600;

export async function handleAdminLogin(req: VercelRequest, res: VercelResponse) {
  if (await limited('admin:' + ip(req), 5, 60)) return res.status(429).json({ error: 'Quá nhiều lần thử.' });
  const input = Login.safeParse(req.body);
  if (!input.success) return res.status(401).json({ error: 'Sai thông tin đăng nhập.' });
  const { username, password } = input.data;
  const [account] = await prisma.$queryRaw<{ id: string; password_hash: string; credential_version: number }[]>`
    select id, password_hash, credential_version from admin_accounts where username = ${username} and active
  `;
  if (!await verifyAdminPassword(password, account?.password_hash) || !account)
    return res.status(401).json({ error: 'Sai thông tin đăng nhập.' });

  const token = newToken();
  const previous = cookie(req, 'admin');
  const created = await prisma.$transaction(async (tx) => {
    const count = await tx.$executeRaw`
      insert into admin_sessions(token_hash, account_id, credential_version, expires_at)
      select ${sha256(token)}, id, credential_version, now() + make_interval(secs => ${sessionSeconds}::double precision)
      from admin_accounts where id = ${account.id}::uuid and credential_version = ${account.credential_version} and active
    `;
    if (count === 1) {
      await tx.$executeRaw`delete from admin_sessions where expires_at <= now() or token_hash = ${previous ? sha256(previous) : ''}`;
    }
    return count;
  });
  if (created !== 1) return res.status(401).json({ error: 'Sai thông tin đăng nhập.' });
  setCookie(res, 'admin', token, sessionSeconds);
  return res.json({ ok: true });
}

export async function handleAdminAccount(action: string, req: VercelRequest, res: VercelResponse) {
  if (action === 'logout' && req.method === 'POST') {
    const token = cookie(req, 'admin');
    if (token && /^[a-zA-Z0-9_-]{43}$/.test(token)) {
      await prisma.$executeRaw`delete from admin_sessions where token_hash = ${sha256(token)}`;
    }
    clearCookie(res, 'admin');
    return res.json({ ok: true });
  }
  const session = await adminSession(req);
  if (!session) return res.status(401).json({ error: 'Chưa xác thực.' });
  const { id, username, role, credentialVersion } = session;
  if (action === 'profile' && req.method === 'GET') return res.json({ username, role });
  if (action === 'profile' && req.method === 'PUT') {
    if (await limited('admin-profile:' + id, 5, 60)) return res.status(429).json({ error: 'Quá nhiều lần thử.' });
    const input = Profile.safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: 'Tên đăng nhập phải có 3–64 ký tự hợp lệ. Mật khẩu mới phải có ít nhất 12 ký tự.' });
    const [account] = await prisma.$queryRaw<{ password_hash: string }[]>`
      select password_hash from admin_accounts where id = ${id}::uuid and active and credential_version = ${credentialVersion}
    `;
    if (!await verifyAdminPassword(input.data.currentPassword, account?.password_hash) || !account)
      return res.status(403).json({ error: 'Mật khẩu hiện tại không đúng hoặc tài khoản vừa thay đổi.' });
    const passwordHash = input.data.newPassword ? await hashAdminPassword(input.data.newPassword) : account.password_hash;
    const updated = await prisma.$executeRaw`
      update admin_accounts as a set username = ${input.data.username}, password_hash = ${passwordHash},
        credential_version = credential_version + 1
      where a.id = ${id}::uuid and a.active and a.credential_version = ${credentialVersion}
        and not exists (select 1 from admin_accounts where username = ${input.data.username} and id <> a.id)
    `.catch(handleUsernameConflict);
    if (!updated) return res.status(409).json({ error: 'Tên đăng nhập đã được sử dụng hoặc tài khoản vừa thay đổi.' });
    clearCookie(res, 'admin');
    return res.json({ ok: true });
  }
  if (action === 'accounts') {
    if (role !== 'owner') return res.status(403).json({ error: 'Bạn không có quyền quản lý tài khoản quản trị.' });
    if (req.method === 'GET') {
      const accounts = await prisma.$queryRaw`select id, username, role, active from admin_accounts order by created_at, username`;
      return res.json({ accounts });
    }
    if (req.method === 'POST') {
      const input = Create.safeParse(req.body);
      if (!input.success) return res.status(400).json({ error: 'Nhập tên đăng nhập hợp lệ và mật khẩu ít nhất 12 ký tự.' });
      const hash = await hashAdminPassword(input.data.password);
      const created = await prisma.$executeRaw`
        insert into admin_accounts(username, password_hash, role)
        values (${input.data.username}, ${hash}, 'admin') on conflict (username) do nothing
      `;
      if (!created) return res.status(409).json({ error: 'Tên đăng nhập đã tồn tại.' });
      return res.status(201).json({ ok: true });
    }
    if (req.method === 'PUT') {
      const input = Manage.safeParse(req.body);
      if (!input.success) return res.status(400).json({ error: 'Thông tin cập nhật không hợp lệ.' });
      const hash = input.data.password ? await hashAdminPassword(input.data.password) : null;
      const changed = await prisma.$executeRaw`
        update admin_accounts set active = coalesce(${input.data.active ?? null}::boolean, active),
          password_hash = coalesce(${hash}::text, password_hash), credential_version = credential_version + 1
        where id = ${input.data.id}::uuid and role = 'admin'
      `;
      if (!changed) return res.status(404).json({ error: 'Không tìm thấy tài khoản có thể cập nhật.' });
      return res.json({ ok: true });
    }
  }
  return res.status(405).json({ error: 'Phương thức không được hỗ trợ.' });
}

function handleUsernameConflict(error: unknown): number {
  const dbError = error as { code?: string; meta?: { code?: string } };
  if (dbError.code === 'P2002' || dbError.meta?.code === '23505') return 0;
  throw error;
}
