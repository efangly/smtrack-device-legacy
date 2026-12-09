FROM --platform=linux/amd64 node:24-alpine AS base

# ── build ───────────────────────────────────────────────────────────────────
# stage นี้ถูกใช้เป็น target ของ job `migrate` ใน docker-compose ด้วย
# เพราะต้องมีทั้ง prisma CLI (devDependency) และโฟลเดอร์ prisma/ ครบถึงจะ migrate ได้
FROM base AS build

WORKDIR /app

COPY package*.json ./

RUN npm ci

COPY . .

# ต้องรันก่อน build เสมอ: Prisma 7 generate client ออกมาเป็น TypeScript ลง
# src/generated/prisma ซึ่ง tsc ต้องคอมไพล์ต่อ (ไม่ใช่ binary engine แบบ Prisma 6)
#
# prisma.config.ts เรียก env('DATABASE_URL') ตั้งแต่ตอนโหลด config จึงต้องมีค่าหลอกไว้ตอน build
# (generate ไม่ได้ต่อ DB จริง ค่านี้ไม่ถูกใช้ — ค่าจริงมาจาก compose/env ตอน runtime)
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build \
    npx prisma generate && npm run build

# ── release ─────────────────────────────────────────────────────────────────
FROM base AS release

WORKDIR /app

ENV NODE_ENV=production

COPY --from=build /app/package*.json ./

COPY --from=build /app/dist ./dist

COPY --from=build /app/node_modules ./node_modules

# ⚠️ TZ นี้เป็นส่วนหนึ่งของ data contract ไม่ใช่แค่ความสวยงามของ log
# dateFormat() (src/common/utils/date.util.ts) เอาเวลา local มาแปะ 'Z' ก่อนเขียนลง DB
# ถ้าเปลี่ยน TZ ค่า "createdAt" ของแถวใหม่จะเลื่อนไปจากแถวเก่าทันที
ENV TZ=Asia/Bangkok

HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -q --spider http://localhost:8080/legacy/health || exit 1

EXPOSE 8080

CMD ["node", "dist/main"]
