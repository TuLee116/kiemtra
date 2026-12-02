import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { PrismaClient } from '@prisma/client';
import { hashAdminPassword } from '../api/_lib/admin-password.ts';

const [input, mode, ...extra] = process.argv.slice(2);
const username = input?.trim().toLowerCase() ?? '';
if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(username) || (mode && mode !== '--reset-password') || extra.length) {
  console.error('Cách dùng: node --env-file=.env scripts/bootstrap-admin.mjs ten.quan.tri [--reset-password]');
  process.exit(1);
}
if (!process.env.DATABASE_URL || !process.stdin.isTTY) {
  console.error('Cần DATABASE_URL của môi trường đích và chạy trong cửa sổ dòng lệnh tương tác.');
  process.exit(1);
}

const muted = new Writable({ write(_chunk, _encoding, done) { done(); } });
const reader = createInterface({ input: process.stdin, output: muted, terminal: true });
reader.on('SIGINT', () => { reader.close(); process.exit(130); });
async function secret(label) {
  process.stdout.write(label);
  const value = await reader.question('');
  process.stdout.write('\n');
  return value;
}

const db = new PrismaClient();
try {
  const password = await secret('Mật khẩu quản trị (12–200 ký tự): ');
  const confirmation = await secret('Nhập lại mật khẩu: ');
  if (password.length < 12 || password.length > 200 || password !== confirmation) {
    console.error('Mật khẩu không hợp lệ hoặc hai lần nhập không khớp.');
    process.exitCode = 1;
  } else {
    const hash = await hashAdminPassword(password);
    const changed = mode
      ? await db.$executeRaw`
        update admin_accounts set password_hash = ${hash}, credential_version = credential_version + 1
        where role = 'owner' and username = ${username}
      `
      : await db.$executeRaw`
        insert into admin_accounts(username, password_hash, role)
        values (${username}, ${hash}, 'owner') on conflict do nothing
      `;
    if (changed !== 1) {
      console.error(mode ? 'Không tìm thấy tài khoản chủ quản.' : 'Đã có chủ quản hoặc tên đăng nhập đã được dùng.');
      process.exitCode = 1;
    } else {
      console.log(mode ? 'Đã đặt lại mật khẩu chủ quản và thu hồi phiên cũ.' : 'Đã tạo tài khoản chủ quản.');
    }
  }
} catch {
  console.error('Không cập nhật được tài khoản. Kiểm tra kết nối và migration 028.');
  process.exitCode = 1;
} finally {
  reader.close();
  await db.$disconnect();
}
