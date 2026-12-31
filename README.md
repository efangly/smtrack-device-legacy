# smtrack-device-legacy (v2)

Service ฝั่ง legacy ของ SMtrack — รับ temperature log จากอุปกรณ์รุ่นเก่า, จัดการ device,
ทำกราฟ/รายงาน และ archive ข้อมูลเก่าขึ้น object storage

**NestJS 11 · Prisma 7 · TimescaleDB · Redis · RustFS/S3**

---

## เปลี่ยนอะไรไปจากของเดิมบ้าง

| เดิม | ตอนนี้ |
|---|---|
| Postgres + **InfluxDB** (เขียนซ้ำสองที่) | **TimescaleDB** ที่เดียว — กราฟ/ประวัติเป็น `time_bucket` SQL |
| `POST /templog` แค่ `emit` เข้า `templog_queue` ให้ consumer ภายนอกเขียน DB | เขียนลง TimescaleDB **ตรง ๆ** response คือแถวที่ commit แล้วจริง |
| backup = `deleteMany` ลบ log เก่ากว่าเที่ยงคืนทิ้ง (ข้อมูลหายถาวร) | **archive จริง** — gzip CSV + sha256 ขึ้น S3/RustFS, restore กลับได้ |
| Prisma 6 (Rust engine) | Prisma 7 + `@prisma/adapter-pg` |
| `process.env` กระจายทั่วโค้ด, RabbitMQ URL production hardcode ไว้ | typed `AppConfig` + `ConfigService` ที่เดียว |
| `JsonLogger` ที่ปิด log level `log` ไว้ | `nestjs-pino` (JSON บน prod, pretty บน dev) |
| `/health` ตอบ ok เสมอ (ไม่มี indicator) | เช็ค Prisma + Redis จริง |
| ไม่มี API docs | Swagger ที่ `/docs` (เฉพาะ non-production) |

RabbitMQ ยังใช้อยู่ทางเดียว: consumer รับ event `onlinestatus` จาก `tms_queue`

---

## เริ่มใช้งาน

```bash
cp .env.example .env
docker compose up -d --build

# API      → http://localhost:8080/legacy
# Swagger  → http://localhost:8080/docs
# RustFS UI → http://localhost:9101   (minioadmin / minioadmin)
```

รันแบบ local (ต้องมี TimescaleDB + Redis อยู่แล้ว):

```bash
npm ci
npx prisma generate      # ต้องรันก่อน build เสมอ — client ออกไปที่ src/generated/prisma
npx prisma migrate deploy
npm run start:dev
```

---

## เรื่องที่ต้องรู้ก่อนแก้โค้ด

### 1. `createdAt` เก็บเวลาไทย ไม่ใช่ UTC

`dateFormat()` (`src/common/utils/date.util.ts`) เอา **local wall-clock** มาแปะ `Z` แล้ว parse
เมื่อ container ตั้ง `TZ=Asia/Bangkok` คอลัมน์ `"createdAt"` จึงเก็บเวลาไทยที่ถูก label ว่าเป็น UTC

ผลที่ตามมา:

- **ห้าม** shift `+7 hours` ใน SQL (Flux เดิมมี `timeShift(7h)` เพราะ Influx เก็บ UTC จริง — คนละกรณีกัน)
- เทียบกับ "ตอนนี้" ต้องใช้ `NOW() AT TIME ZONE 'Asia/Bangkok'` ห้ามใช้ `NOW()` เฉย ๆ หรือ `'UTC'`
- `ENV TZ` ใน Dockerfile เป็นส่วนหนึ่งของ data contract เปลี่ยนแล้วแถวใหม่จะเลื่อนจากแถวเก่าทันที

### 2. composite PK กับ `prisma migrate`

`TempLogs` / `TempLogArchive` เป็น hypertable ซึ่งบังคับให้ partitioning column อยู่ใน PK
DB จริงจึงเป็น `PRIMARY KEY ("id", "createdAt")` แต่ `schema.prisma` ประกาศ `@id` เดี่ยว
(Prisma ประกาศ composite คู่กับ `@default(uuid())` ไม่ได้)

**ทุกครั้งที่รัน `prisma migrate dev`** ไฟล์ที่ generate ออกมาจะมี DDL พยายาม drop composite PK
กลับเป็น single — ต้องเปิดไฟล์ลบบรรทัดพวกนั้นทิ้งก่อน apply ไม่งั้น hypertable พังทั้งสองตัว

### 3. retention policy ลบข้อมูลจริง

`prisma/migrations/*_templogs_retention_policy/` แยกออกมาเป็น migration ต่างหากโดยตั้งใจ —
apply แล้ว TimescaleDB จะเริ่ม drop chunk ที่เก่ากว่าที่ตั้งไว้ (ใช้งานจริง 60 วัน) ภายในไม่กี่นาที
**ต้อง export เดือนเก่าให้ครบก่อน** อ่านหัวไฟล์ migration ก่อนรันบน production

---

## สิทธิ์การเห็นข้อมูล (`src/common/scope.ts`)

รับเฉพาะ access token ของ auth v2 (`tenantId`, `departmentIds` — id ชุดเดียวกับ hospital/ward เดิม)
`JWT_SECRET` ต้องตรงกับของ auth v2 และ token v1 ได้ 401 จึงต้อง deploy พร้อม cutover

| role | เห็นอะไร |
|---|---|
| `SUPER` | ทุกเครื่อง |
| `SERVICE` | ทุกโรงพยาบาลยกเว้น `HID-DEVELOPMENT` |
| `ADMIN`, `LEGACY_ADMIN` | โรงพยาบาลของตัวเอง |
| role อื่นทั้งหมด | เฉพาะวอร์ดของตัวเอง ไม่มีวอร์ด = ไม่เห็นอะไร |

route ที่ระบุเครื่องตรง ๆ ตอบ 404 เมื่ออยู่นอกสิทธิ์ route ใหม่ที่อ่าน `Devices` หรือ `TempLogs`
ต้องใช้ `deviceScope` / `templogScope` / `assertDeviceVisible` เสมอ และใส่ scope ใน cache key

## Archive

- **cron** ตี 3 ของวันที่ 1 ทุกเดือน export **เดือนที่แล้ว** (retention 60 วัน = `ARCHIVE_RETENTION_DAYS`
  เหลือเวลาแก้ถ้าพลาดประมาณ 29 วัน; ที่ 30 วันจะไม่ทัน เพราะ chunk กว้าง 30 วันไม่ตรงเดือน)
- CLI สำหรับ CronJob: `legacy-archive-monthly.js --previous-month` และ `--check`
  (เดือนที่จบแล้วและยังมีแถวในตารางต้องมี archive ไม่งั้น exit 1)
- ไฟล์: `temp-logs/{YYYY}/{MM}/temp-logs-{YYYY-MM}.csv.gz` + `.meta.json` (rowCount, sha256, ลำดับคอลัมน์)
- export แล้วนับแถวเทียบกับ DB ถ้าไม่ตรง **ลบไฟล์ทิ้งแล้ว throw** ไม่ปล่อยไฟล์ครึ่ง ๆ กลาง ๆ ไว้
- restore ทั้งเดือนเป็น transaction เดียว เข้าครบหรือไม่เข้าเลย

| endpoint | ทำอะไร |
|---|---|
| `GET /legacy/backup/months` | เดือนที่มีไฟล์อยู่บน storage + สถานะ restored |
| `POST /legacy/backup/exports/:month` | export เดือนนั้นขึ้น storage (เรียกซ้ำได้) |
| `POST /legacy/backup/restores/:month` | ดึงกลับเข้า `TempLogArchive` |
| `DELETE /legacy/backup/restores/:month` | ลบเดือนที่ restore ไว้ออกจาก DB (ไฟล์ยังอยู่) |

ทุก endpoint ต้องใช้ JWT ที่มี role `SUPER` หรือ `SERVICE`

`meta.json` บันทึก **ลำดับคอลัมน์** ไว้เสมอ เพราะ `COPY ... FROM STDIN` อ่านไฟล์ตามลำดับที่ระบุใน
statement ไม่ได้อ่านจาก header — ถ้าไม่เก็บไว้ วันที่ schema เพิ่มคอลัมน์ ไฟล์เก่าจะ restore ไม่ได้อีกเลย

ทดสอบครบวงจร (ต้องรัน `docker compose up -d` ก่อน):

```bash
bash scripts/test-backup.sh
```

seed 5000 แถวในเดือน M-7 → export → ตรวจ sha256/gzip → ลบแถวจำลอง chunk drop → restore →
เทียบ count/sum/min/max → ทดสอบ guard (409 restore ซ้ำ, 400 retention window, 401/403, rollback)

---

## Sync ข้อมูลจากระบบเก่า (ชั่วคราว)

ระหว่างรอเปิดใช้งาน มี CLI sync ทางเดียวจาก DB ของระบบเก่า ดู [scripts/legacy-sync/README.md](scripts/legacy-sync/README.md)

## คำสั่งที่ใช้บ่อย

```bash
npm run start:dev        # dev + watch
npm run build            # ต้อง prisma generate ก่อน
npm test                 # unit test
npm run lint             # eslint (flat config)
npm run prisma:migrate   # migrate dev — อ่านหัวข้อ "composite PK" ก่อน
npm run docker:logs      # ดู log ของ app ใน compose
```

---

## Deploy

Kubernetes manifest ไม่ได้อยู่ใน repo นี้ — อยู่ที่ repo gitops `efangly/thanes-configs`
โฟลเดอร์ `smtrack-legacy-v2` (kustomize + Argo CD) อ่าน README ในนั้นก่อนติดตั้งครั้งแรก
โดยเฉพาะเรื่อง migration ที่ลบข้อมูล

push เข้า `main` → CI ทดสอบ → build image `siamatic/tms-backend:sha-xxxxxxx` (และ `-migrate`)
→ อัปเดต tag ใน repo gitops → Argo CD sync ให้เอง

## Go (ชั่วคราวจนกว่าจะสลับ)

กำลังเขียนใหม่ด้วย Go Fiber v3 + GORM ดู [go/README.md](go/README.md) และ contract test ที่ [test/blackbox](test/blackbox/README.md)
