# เฟส 0: ตรวจข้อมูลจริง (อ่านอย่างเดียว)

กรอกผลในช่อง "ผล" ก่อนเริ่มเขียน backfill

## 1. Postgres ของระบบเก่า
```sql
SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;
SELECT current_user, current_database(), inet_server_addr();
SELECT has_table_privilege('"TempLogs"', 'INSERT, UPDATE, DELETE') AS can_write;  -- ควรเป็น f
SELECT count(*) FROM "Devices";
SELECT count(*), min("createdAt"), max("createdAt") FROM "TempLogs";
SELECT pg_size_pretty(pg_total_relation_size('"TempLogs"'));
SELECT "createdAt"::date AS day, count(*) FROM "TempLogs" GROUP BY 1 ORDER BY 1 DESC LIMIT 14;
SELECT column_name FROM information_schema.columns WHERE table_name = 'Devices' AND column_name = 'online';
EXPLAIN ANALYZE SELECT * FROM "TempLogs" WHERE "createdAt" >= (now() AT TIME ZONE 'Asia/Bangkok') - interval '10 minutes';
```
ผล (2026-12-08 22:37 น.):
- PostgreSQL 18, user เป็น superuser (ยังไม่ใช่ read-only) ตอนตรวจบังคับ read-only ที่ session
- Devices 474 แถว, มีคอลัมน์ `online`
- TempLogs 50,348 แถว จาก 237 อุปกรณ์ ขนาด 105 MB ช่วง 2026-12-08 00:00:00 ถึง 22:37:29 (มีแค่วันนี้)
- index มีแค่ PK; query แถว 10 นาทีล่าสุดใช้ 33 ms
- ปลายทาง `smtrack_legacy`: PostgreSQL 17, TimescaleDB 2.31.0, ยังไม่มีตารางและ migration

## 2. cron ลบรายคืน
ตรวจว่าแอปที่เรียก `DELETE /legacy/backup/:id` (`SMtrack/test/src/backup`) deploy อยู่ไหม และรันกี่โมง
(ดู `kubectl get deploy,cronjob -A` และ log ของ gateway)

ผล: ข้อมูลเหลือเฉพาะตั้งแต่ 00:00 ของวันนี้ แสดงว่ามีการลบรายคืนจริง (ยังไม่ได้ดูที่ตัว deployment)

## 3. MongoDB `templogs`
```js
db.templogs.estimatedDocumentCount()
db.templogs.find().sort({ _id: 1 }).limit(3)
db.templogs.find().sort({ _id: -1 }).limit(3)
db.templogs.distinct('createdAt').length   // น้อยมาก = createdAt เชื่อไม่ได้
```
ผล: ยังตรวจไม่ได้ ต่อ `MONGO_BACKUP_URL` (วง LAN) จากเครื่องที่ตรวจแล้ว timeout

## 4. InfluxDB
```bash
influx bucket list   # retention ของ bucket
```
```flux
from(bucket: "<bucket>") |> range(start: 0)
  |> filter(fn: (r) => r._measurement == "templog" and r._field == "temp")
  |> group() |> count()
// เปลี่ยน count() เป็น first() / last() เพื่อดูช่วงเวลา
// ทำซ้ำกับ measurement "templog-alert" field "message"
```
ผล: ยังตรวจไม่ได้ ไม่มีค่าเชื่อมต่อ InfluxDB ใน `.env`

## 5. เขตเวลา
เลือกอุปกรณ์หนึ่งตัวและช่วง 5 นาที เทียบ Postgres `createdAt`, เวลาใน Mongo `_id`
(`_id.getTimestamp()`) และ Influx `_time` คาดว่า Postgres = อีกสองแหล่ง + 7 ชม.

ผล: Postgres เก็บเวลาไทย (max `createdAt` ตรงกับเวลาไทยตอนตรวจ) ส่วน Mongo/Influx ยังไม่ได้เทียบ

## 6. พื้นที่
ดิสก์ของ DB ใหม่และ bucket archive พอกับปริมาณในข้อ 1, 3, 4 หรือไม่

ผล:
