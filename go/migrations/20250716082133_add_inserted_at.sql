-- +goose Up
-- AlterTable
ALTER TABLE "Devices" ADD COLUMN     "insertedAt" TIMESTAMP(3);

