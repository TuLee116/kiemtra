import { expect, it } from 'vitest';
import { hashAdminPassword, verifyAdminPassword } from './admin-password.js';

it('uses an independent salt and validates only the correct password', async () => {
  const password = 'mật-khẩu-thử-nghiệm';
  const [first, second] = await Promise.all([hashAdminPassword(password), hashAdminPassword(password)]);
  expect(first).not.toBe(second);
  expect(first).not.toContain(password);
  await expect(verifyAdminPassword(password, first)).resolves.toBe(true);
  await expect(verifyAdminPassword(password + 'x', first)).resolves.toBe(false);
  await expect(verifyAdminPassword(password, 'malformed')).resolves.toBe(false);
});
