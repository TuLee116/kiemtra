# Triển khai lên Railway

Ứng dụng chạy trên Railway bằng một Node server (`server/index.ts`). Server này phục vụ giao diện đã build trong `dist/` và các API trong `api/`, với cùng security headers như `vercel.json`. Phần cấu hình Vercel vẫn được giữ nguyên.

## Các bước

1. Vào https://railway.com, chọn **New Project → Deploy from GitHub repo**, rồi chọn repo `TuLee116/kiemtra`.
2. Thêm database: trong project chọn **+ New → Database → PostgreSQL**. Nếu muốn giữ Prisma Postgres cũ thì dán URL của nó vào bước 3.
3. Mở service web, vào tab **Variables**, rồi thêm các biến sau:
   | Biến | Giá trị |
   |---|---|
   | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (tham chiếu tới DB Railway) hoặc URL Prisma Postgres |
   | `APP_ORIGIN` | `https://<domain-railway>` (scheme + hostname, không có `/` ở cuối) |
4. Vào **Settings → Networking → Generate Domain**, sau đó cập nhật lại `APP_ORIGIN` cho đúng domain vừa tạo.
5. Railway tự đọc `railway.json`:
   - Build: `npm run build`
   - Trước mỗi lần deploy: `npm run railway:migrate`. Lệnh này chạy `prisma migrate deploy` rồi kiểm tra DB đã đủ bảng và hàm.
   - Start: `npm start`
   - Healthcheck: `/healthz`
6. Tạo tài khoản quản trị đầu tiên một lần, trên máy có Railway CLI:
   ```
   railway link
   railway run node scripts/bootstrap-admin.mjs ten.quan.tri
   ```
   Lưu ý: nếu `DATABASE_URL` là host nội bộ `*.railway.internal` thì máy local không kết nối được. Khi đó hãy dùng `DATABASE_PUBLIC_URL` của service Postgres:
   ```
   DATABASE_URL="<DATABASE_PUBLIC_URL>" node scripts/bootstrap-admin.mjs ten.quan.tri
   ```

## Khác biệt so với Vercel

- **Vercel Queue** (dùng để chốt nộp bài hàng loạt): khi chạy ngoài Vercel, server tự xử lý batch sau 13 giây ngay trong tiến trình, và thử lại mỗi 5 giây cho tới khi xong. Trang admin cũng gọi `PUT /api/admin/submit-in-progress` mỗi 2 giây, nên batch vẫn hoàn tất kể cả khi server khởi động lại.
- Nên chạy **1 replica**: đủ cho tải thi nội bộ và tránh xử lý trùng batch (hàm SQL đã chống trùng, nhưng 1 replica là đơn giản nhất).

## Chạy thử trên máy

```
npm install
npm run build
DATABASE_URL=... APP_ORIGIN=http://localhost:3000 npm start
```
