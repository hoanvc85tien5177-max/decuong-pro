import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAppServer } from './server.js';
import { seedInitialDecksIfEmpty } from './seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3456);
const HOST = process.env.HOST || '127.0.0.1';
const DATA_DIR = process.env.DATA_DIR || path.resolve(__dirname, '../data');
const PUBLIC_DIR = path.resolve(__dirname, '../public');

async function main() {
  const { server, store } = await createAppServer({
    dataDir: DATA_DIR,
    publicDir: PUBLIC_DIR
  });

  const { seeded } = await seedInitialDecksIfEmpty(store);
  if (seeded > 0) {
    console.log(`[Seed] Đã nạp tự động ${seeded} bộ đề mẫu từ Desktop.`);
  }

  server.listen(PORT, HOST, () => {
    console.log(`========================================================`);
    console.log(`  ĐềCươngPro đang chạy tại: http://${HOST}:${PORT}`);
    console.log(`  Lưu trữ dữ liệu : ${store.storageMode === 'postgres' ? 'Neon PostgreSQL (Vĩnh viễn)' : 'Local JSON (./data)'}`);
    console.log(`  Tài khoản Admin : PThanhT / ${process.env.ADMIN_PASSWORD ? '(theo ADMIN_PASSWORD)' : '(mật khẩu đã cấu hình)'}`);
    console.log(`========================================================`);
  });
}

main().catch((err) => {
  console.error('Lỗi khởi động server:', err);
  process.exit(1);
});
