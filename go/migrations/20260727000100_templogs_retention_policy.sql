-- +goose Up
-- ⚠️ อ่านก่อน apply บน production
--
-- migration นี้แยกออกมาจาก _timescale_hypertable โดยตั้งใจ เพราะมันทำลายข้อมูลได้ทันที:
-- TimescaleDB จะเริ่ม drop chunk ที่เก่ากว่า 6 เดือน "ภายในไม่กี่นาที" หลัง apply
-- ถ้ายังไม่ได้ export เดือนเก่า ๆ ขึ้น object storage ข้อมูลจะหายถาวร ไม่มีทางกู้
--
-- ขั้นตอนที่ถูกต้อง:
--   1. apply _timescale_hypertable ก่อน แล้วปล่อยระบบรันจนแน่ใจว่า export ทำงานได้
--   2. ไล่ export เดือนที่เก่ากว่า 6 เดือนย้อนหลังให้ครบ:
--        POST /legacy/backup/exports/YYYY-MM
--      แล้วเช็ค GET /legacy/backup/months ว่าครบทุกเดือนจริง
--   3. ค่อย apply migration นี้
--
-- ถอนออกภายหลัง: SELECT remove_retention_policy('"TempLogs"');
--
-- 6 เดือนต้องตรงกับ ARCHIVE_RETENTION_MONTHS — cron จะ export เดือนที่อายุครบ 5 เดือน
-- เหลือ buffer อีก 1 เดือนก่อน policy ตัวนี้จะ drop chunk จริง

SELECT add_retention_policy('"TempLogs"', INTERVAL '6 months');

