-- +goose Up
-- AlterTable
ALTER TABLE "Devices" ADD COLUMN     "hospitalName" TEXT,
ADD COLUMN     "wardName" TEXT;

