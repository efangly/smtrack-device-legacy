# legacy sync: ระบบเก่า → legacy_backend (ทางเดียว, ชั่วคราว)

โค้ด: `src/cli/legacy-sync.ts`, `src/legacy-sync/`

## สถานะ
| ส่วน | สถานะ |
|---|---|
| ตัว sync ต่อเนื่อง + verify + health | รันกับข้อมูลจริงตั้งแต่ 2026-12-08, ขึ้น k8s (`thanes-cluster`) 2026-12-09 |
| ตรวจข้อมูลจริง ([inspect.md](inspect.md)) | Postgres แล้ว, Mongo / InfluxDB ยังไม่ได้ตรวจ |
| backfill ประวัติจาก Mongo / InfluxDB | ยังไม่เขียน รอผล inspect |
| archive เดือนเก่า + เปิด retention | ยังไม่ได้ทำ ต้องหลัง backfill |

## ก่อนรันครั้งแรก
1. DB ใหม่: กัน retention ไว้ก่อน แล้วค่อย migrate
   ```bash
   npx prisma migrate resolve --applied 20260727000100_templogs_retention_policy
   npx prisma migrate deploy
   ```
   ถ้า policy ถูกสร้างไปแล้ว: `SELECT remove_retention_policy('"TempLogs"');`
2. ช่วงรอเปิดใช้ ระบบใหม่ต้อง **ไม่ตั้ง `RABBITMQ_URL`** และไม่เปิด ingress `/legacy`
3. `SOURCE_DATABASE_URL` ใช้ user read-only
4. `JWT_SECRET`, `DEVICE_SECRET` ต้องตรงกับระบบเก่า

## Push alert ไปแอปใหม่
ตั้ง `NOTIFICATION_PUSH_ENABLED=true` และ `NOTIFICATION_RABBITMQ_URL` (broker เดียวกับ `fcm-service`)
ให้ตัว sync ค่าเริ่มคือปิด

- ส่งแถว `isAlert` ที่อายุไม่เกิน 15 นาที เข้า `fcm_notification_queue` ครั้งเดียว (จดไว้ที่ `legacy_sync.pushed`)
- เปิดครั้งแรก alert ของ 15 นาทีล่าสุดจะถูกส่งทันที
- broker ล่ม: log `alert push failed` แล้ว sync ต่อ ค้างเกิน 15 นาทีจะไม่ส่งย้อนหลัง
- หลัง cutover API เป็นคนส่ง ต้องตั้ง env ชุดเดียวกันให้ API

## คำสั่ง
CLI ไม่โหลด `.env` เอง (กันรันใส่ DB จริงโดยไม่ตั้งใจ)
```bash
npm run build
node --env-file=<file> dist/cli/legacy-sync.js            # รันต่อเนื่อง
node --env-file=<file> dist/cli/legacy-sync.js --once     # หนึ่งรอบเต็ม
node --env-file=<file> dist/cli/legacy-sync.js --verify   # เทียบสองฝั่ง, exit 1 ถ้าไม่ตรง
node --env-file=<file> dist/cli/legacy-sync.js --health   # exit 1 ถ้า heartbeat เก่า
```
บน k8s: `infrastructure/gitops/smtrack-legacy-v2/sync.yaml` (apply เอง)
- secret `smtrack-legacy-v2-sync-secrets`: `DATABASE_URL`, `SOURCE_DATABASE_URL`
- image build เอง: `siamatic/tms-backend:sync-<commit>` แก้โค้ด sync แล้วต้อง build, push และแก้ tag ใน `sync.yaml`

## พฤติกรรม
- `Devices` ตามต้นทางทั้งเพิ่ม/แก้/ลบ ยกเว้นตัวที่ยังมี log ในปลายทาง (เก็บไว้)
- `TempLogs` เพิ่ม/แก้ตามต้นทาง ส่วนการลบตามเฉพาะแถวของวันนี้ (เวลาไทย)
  การลบรายคืนของระบบเก่าจึงไม่กระทบ และการลบด้วยมือของวันก่อนๆ จะไม่ตามไป
- ช่วง 15 นาทีก่อนเที่ยงคืนจะไม่ลบตามเลย
- ต้นทางไม่มีอุปกรณ์เลยแต่ปลายทางมี → หยุดด้วย error (กันต่อผิด DB)

รายการที่ต้องตัดสินใจ:
```sql
SELECT * FROM legacy_sync.issues;  -- device_retained, device_blocked
```
`device_blocked` = อุปกรณ์ใหม่ใช้ `sn`/`seq` ซ้ำกับตัวที่เก็บค้างไว้ ทำให้ `--verify` ไม่ผ่านจนกว่าจะแก้

## ข้อควรระวัง
- ถ้าตัว sync หยุดข้ามเวลาที่ระบบเก่าลบ log รายคืน ช่วงนั้นต้องเติมจาก InfluxDB/Mongo
- **ห้ามรันหลังระบบใหม่รับข้อมูลจริงแล้ว** แถวที่ระบบใหม่เขียนเองจะถูกลบ
- DB เก่าไม่มี index ที่ `createdAt` ทุกรอบเร็วสแกนทั้งตาราง ถ้าตารางใหญ่ให้เพิ่ม `LEGACY_SYNC_INTERVAL_SECONDS`

## Cutover
ก่อนวันจริง
- `--verify` ผ่านติดต่อกัน 3 วัน, `legacy_sync.issues` ถูกเคลียร์
- ระบบใหม่มีการแจ้งเตือน alert (socket + Firebase) ที่ตอนนี้อยู่ใน `smtrack-insert-templog`
- ระบบใหม่รับ `update-hospital` / `update-ward` หรือมีวิธีอื่น
- ยืนยัน URL ที่อุปกรณ์/แอปเรียก

วันจริง
1. หยุดรับข้อมูลที่ระบบเก่า และปิด cron ลบรายคืน
2. รอ `templog_queue` ว่าง
3. `--once` แล้ว `--verify`
4. ลบ/scale ตัว sync และ CronJob ของมันทั้งหมด
5. scale ระบบเก่าและ `insert-templog` เป็น 0, ตั้ง `RABBITMQ_URL`, ล้าง Redis ของระบบใหม่, สลับ ingress
6. ทดสอบส่ง log จากอุปกรณ์จริง ตรวจกราฟและ alert

Rollback: สลับ route กลับและ scale ระบบเก่าขึ้น ข้อมูลที่เข้าระบบใหม่แล้วไม่ถูกส่งกลับ

หลังนิ่งแล้ว: ลบโค้ด sync, `DROP SCHEMA legacy_sync CASCADE;`, manifest และ secret ของต้นทาง
