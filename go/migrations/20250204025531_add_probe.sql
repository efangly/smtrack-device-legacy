-- +goose Up
-- AlterTable
ALTER TABLE "TempLogs" ADD COLUMN     "probe" TEXT;

