-- +goose Up
-- "Devices"."online" มีใน schema.prisma ตั้งแต่ 6bc1f08 แต่ไม่เคยมี migration
-- IF NOT EXISTS เพราะ DB บางตัวอาจเพิ่มคอลัมน์นี้ด้วยมือ/db push ไปแล้ว
ALTER TABLE "Devices" ADD COLUMN IF NOT EXISTS "online" BOOLEAN;

