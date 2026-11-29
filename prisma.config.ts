import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

// Prisma 7: env ไม่ถูกโหลดอัตโนมัติแล้ว + url ย้ายออกจาก datasource block มาที่นี่
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: env('DATABASE_URL'),
  },
});
