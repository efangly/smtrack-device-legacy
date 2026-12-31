-- +goose Up
-- เขียนมือทั้งไฟล์ เพราะต้องต่อท้ายด้วย TimescaleDB DDL (create_hypertable / compression policy)
-- ที่ `prisma migrate diff` มองไม่เห็น
--
-- ⚠️ migration ถัดไปที่ generate ด้วย `prisma migrate dev` จะพยายาม "แก้" composite PK ของ
-- TempLogs/TempLogArchive กลับเป็น single-column PK เสมอ (เพราะ schema.prisma ประกาศ @id เดี่ยว)
-- ต้องเปิดไฟล์ที่ generate มาลบบรรทัดพวกนั้นทิ้งก่อน apply ไม่งั้น hypertable พังทั้งสองตัว

CREATE EXTENSION IF NOT EXISTS timescaledb;

-- ---------------------------------------------------------------------------
-- ตารางใหม่
-- ---------------------------------------------------------------------------

-- ปลายทางของ restore: คอลัมน์เหมือน TempLogs ทุกตัว ตามลำดับเดียวกัน แต่ไม่มี FK ไป Devices
-- (ข้อมูล archive ต้องอยู่รอดแม้ device ต้นทางถูกลบไปแล้ว)
CREATE TABLE "TempLogArchive" (
    "id" TEXT NOT NULL,
    "mcuId" TEXT NOT NULL,
    "internet" BOOLEAN NOT NULL DEFAULT false,
    "door" BOOLEAN NOT NULL DEFAULT false,
    "plugin" BOOLEAN NOT NULL DEFAULT false,
    "tempValue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "realValue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "date" TEXT,
    "time" TEXT,
    "isAlert" BOOLEAN NOT NULL DEFAULT false,
    "message" TEXT,
    "probe" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TempLogArchive_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "archive_export" (
    "month" DATE NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "objectKey" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "archive_export_pkey" PRIMARY KEY ("month")
);

CREATE TABLE "archive_restore" (
    "month" DATE NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "objectKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "archive_restore_pkey" PRIMARY KEY ("month")
);

-- ---------------------------------------------------------------------------
-- TempLogs -> hypertable
-- ---------------------------------------------------------------------------

-- query หลักทุกอัน (กราฟ/history/findOne) คือ "mcuId + ช่วงเวลา"
CREATE INDEX "TempLogs_mcuId_createdAt_idx" ON "TempLogs"("mcuId", "createdAt" DESC);

-- hypertable บังคับให้ partitioning column อยู่ใน PK ด้วย จึงต้องเปลี่ยนเป็น composite
ALTER TABLE "TempLogs" DROP CONSTRAINT "TempLogs_pkey";
ALTER TABLE "TempLogs" ADD CONSTRAINT "TempLogs_pkey" PRIMARY KEY ("id", "createdAt");

-- migrate_data => true จำเป็น เพราะตารางนี้มีข้อมูล production อยู่แล้ว
SELECT create_hypertable('"TempLogs"', 'createdAt', migrate_data => true);

-- chunk ละ 1 เดือน ให้ตรงกับจังหวะ export/drop รายเดือน
-- (ค่า default ของ TimescaleDB คือ 7 วัน ซึ่งทำให้ 1 เดือนกินหลาย chunk โดยไม่จำเป็น)
SELECT set_chunk_time_interval('"TempLogs"', INTERVAL '1 month');

-- ---------------------------------------------------------------------------
-- TempLogArchive -> hypertable (ถาวร ไม่มี retention แต่บีบอัด)
-- ---------------------------------------------------------------------------

ALTER TABLE "TempLogArchive" DROP CONSTRAINT "TempLogArchive_pkey";
ALTER TABLE "TempLogArchive" ADD CONSTRAINT "TempLogArchive_pkey" PRIMARY KEY ("id", "createdAt");
SELECT create_hypertable('"TempLogArchive"', 'createdAt', chunk_time_interval => INTERVAL '1 month');

CREATE INDEX "TempLogArchive_mcuId_createdAt_idx" ON "TempLogArchive"("mcuId", "createdAt" DESC);

-- restore ทีละเดือน = 1 chunk พอดี และหลัง restore แทบไม่มีการเขียนอีก จึงบีบอัดได้เต็มที่
ALTER TABLE "TempLogArchive" SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = '"mcuId"',
  timescaledb.compress_orderby = '"createdAt" DESC'
);
SELECT add_compression_policy('"TempLogArchive"', INTERVAL '3 days');

-- ---------------------------------------------------------------------------
-- View รวมสำหรับรายงานที่คร่อมเส้น retention
-- ข้อมูลใหม่อยู่ TempLogs, ที่เก่ากว่านั้นต้อง restore ลง TempLogArchive ก่อนถึงจะเห็น
-- ⚠️ UNION ALL — ถ้าเดือนไหนมีทั้งสองที่พร้อมกันจะนับซ้ำ ArchiveRestoreService จึงกัน
--    ไม่ให้ restore เดือนที่ยังอยู่ใน retention window
-- ---------------------------------------------------------------------------
CREATE VIEW "TempLogsAll" AS
  SELECT "id", "mcuId", "internet", "door", "plugin", "tempValue", "realValue",
         "date", "time", "isAlert", "message", "probe", "createdAt", "updatedAt"
  FROM "TempLogs"
  UNION ALL
  SELECT "id", "mcuId", "internet", "door", "plugin", "tempValue", "realValue",
         "date", "time", "isAlert", "message", "probe", "createdAt", "updatedAt"
  FROM "TempLogArchive";

