// Non-interactive owner account creation (for consoles where hidden password input does not work).
// Usage:
//   npx tsx scripts/create-admin.mjs <username> '<password>'            create owner (only if none exists)
//   npx tsx scripts/create-admin.mjs <username> '<password>' --reset    reset an existing owner's password
import { PrismaClient } from '@prisma/client';
import { hashAdminPassword } from '../api/_lib/admin-password.ts';

const [input, password, mode, ...extra] = process.argv.slice(2);
const username = input?.trim().toLowerCase() ?? '';
if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(username) || !password || (mode && mode !== '--reset') || extra.length) {
  console.error("Cách dùng: npx tsx scripts/create-admin.mjs ten.dang.nhap 'MatKhau' [--reset]");
  console.error('Tên: 3–64 ký tự, chữ thường không dấu, số, dấu . _ -');
  process.exit(1);
}
if (password.length < 12 || password.length > 200) {
  console.error(`Mật khẩu phải từ 12 đến 200 ký tự (đang có ${password.length} ký tự).`);
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error('Thiếu DATABASE_URL.');
  process.exit(1);
}

const db = new PrismaClient();
try {
  const hash = await hashAdminPassword(password);
  if (mode === '--reset') {
    const changed = await db.$executeRaw`
      update admin_accounts set password_hash = ${hash}, credential_version = credential_version + 1, active = true
      where role = 'owner' and username = ${username}
    `;
    console.log(changed === 1
      ? `Đã đặt lại mật khẩu cho chủ quản "${username}".`
      : `Không tìm thấy chủ quản "${username}".`);
    if (changed !== 1) process.exitCode = 1;
  } else {
    const [{ owners }] = await db.$queryRaw`select count(*)::int as owners from admin_accounts where role = 'owner'`;
    if (owners > 0) {
      const rows = await db.$queryRaw`select username from admin_accounts where role = 'owner' order by created_at`;
      console.error(`Đã có chủ quản: ${rows.map((r) => r.username).join(', ')}. Dùng --reset để đặt lại mật khẩu.`);
      process.exitCode = 1;
    } else {
      const created = await db.$executeRaw`
        insert into admin_accounts(username, password_hash, role) values (${username}, ${hash}, 'owner')
        on conflict do nothing
      `;
      console.log(created === 1 ? `Đã tạo tài khoản chủ quản "${username}".` : 'Tên đăng nhập đã được dùng.');
      if (created !== 1) process.exitCode = 1;
    }
  }
} catch (error) {
  console.error('Không cập nhật được tài khoản:', error?.message ?? error);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
