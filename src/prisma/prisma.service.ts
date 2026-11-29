import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { AppConfig } from '../config/configuration';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor(config: ConfigService<AppConfig>) {
    // Prisma 7 เป็น Rust-free — ต้องต่อ DB ผ่าน driver adapter (pg) เสมอ
    super({
      adapter: new PrismaPg({
        connectionString: config.get('databaseUrl', { infer: true }),
        // ไม่ตั้งค่านี้ pg จะไม่มี connect timeout เลย (default 0) — ถ้า DB unreachable
        // แบบไม่ refuse ทันที (เช่น firewall drop packet) $connect() จะค้างตลอดไป
        // ทำให้ NestFactory.create() ไม่ resolve → bootstrap ค้างเงียบ ไม่มี log อะไรเลย
        connectionTimeoutMillis: 10_000,
      }),
    });
  }

  // ของเดิม catch error ตอน $connect ทิ้งแล้วปล่อยให้ bootstrap เดินต่อ — service ขึ้นมา
  // แบบ "healthy" ทั้งที่ต่อ DB ไม่ได้ ทุก request ถึงค่อยพังทีละอัน ปล่อยให้ throw ดีกว่า
  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.logger.log('Prisma connected');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
    this.logger.log('Prisma disconnected');
  }
}
