import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { AppConfig } from '../config/configuration';

/** Cache layer — ห่อ ioredis พร้อม get/set/del และ cache-aside helper (getOrSet) */
@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private client?: Redis;

  constructor(private readonly config: ConfigService<AppConfig>) {}

  onModuleInit(): void {
    const url = this.config.get('redisUrl', { infer: true })!;
    // Redis เป็นแค่ cache: คำสั่งต้องล้มเร็ว ไม่ค้างรอคิวระหว่างต่อไม่ติด และไม่ให้ request ช้าตาม
    this.client = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      commandTimeout: 1000,
    });
    this.client.on('error', (err) => this.logger.error(`Redis error: ${err.message}`));
    void this.client
      .connect()
      .catch((err) => this.logger.warn(`Redis connect failed: ${err.message}`));
    // ⚠️ ของเดิมเรียก flushAll() ตรงนี้ — ล้าง Redis ทั้ง instance ที่ service อื่นใช้ร่วมกันอยู่
    // ทุกครั้งที่ pod restart ห้ามเอากลับมา ถ้าต้องล้างจริงให้ลบเฉพาะ prefix ของตัวเอง
  }

  async onModuleDestroy(): Promise<void> {
    // quit() โยน error ถ้ายังต่อไม่ติด
    await this.client?.quit().catch(() => this.client?.disconnect());
  }

  /** ใช้โดย health check เท่านั้น — โยน error เมื่อ Redis ใช้ไม่ได้ */
  async ping(): Promise<void> {
    await this.client?.ping();
  }

  /** Redis ล่ม = cache miss ไม่ใช่ error */
  async get(key: string): Promise<string | null> {
    try {
      return (await this.client?.get(key)) ?? null;
    } catch (err) {
      this.logger.warn(`Redis get failed for ${key}: ${this.msg(err)}`);
      return null;
    }
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (!this.client) return;
    try {
      if (ttlSeconds) {
        await this.client.set(key, value, 'EX', ttlSeconds);
      } else {
        await this.client.set(key, value);
      }
    } catch (err) {
      this.logger.warn(`Redis set failed for ${key}: ${this.msg(err)}`);
    }
  }

  async del(key: string): Promise<void> {
    try {
      await this.client?.del(key);
    } catch (err) {
      this.logger.warn(`Redis del failed for ${key}: ${this.msg(err)}`);
    }
  }

  /**
   * ลบ key ทั้งหมดที่ match pattern ด้วย SCAN
   * (ของเดิม del() ใช้ KEYS ซึ่ง block Redis ทั้ง instance ระหว่างสแกน — ห้ามใช้บน production)
   */
  async delByPattern(pattern: string): Promise<void> {
    if (!this.client) return;
    try {
      const stream = this.client.scanStream({ match: pattern, count: 100 });
      for await (const keys of stream as AsyncIterable<string[]>) {
        if (keys.length) await this.client.del(...keys);
      }
    } catch (err) {
      this.logger.warn(`Redis delByPattern failed for ${pattern}: ${this.msg(err)}`);
    }
  }

  /** cache-aside: hit คืนจาก Redis, miss/error เรียก factory() แล้ว best-effort เขียนกลับ */
  async getOrSet<T>(key: string, ttlSeconds: number, factory: () => Promise<T>): Promise<T> {
    const cached = await this.get(key);
    if (cached !== null) {
      try {
        return JSON.parse(cached) as T;
      } catch (err) {
        this.logger.warn(`Redis value for ${key} is not JSON: ${this.msg(err)}`);
      }
    }

    const value = await factory();
    await this.set(key, JSON.stringify(value), ttlSeconds);
    return value;
  }

  /**
   * นับ request ของ device ในหน้าต่าง 5 นาที (ปัดลงเป็นช่วง) — คืนค่านับหลัง +1
   * ใช้เป็น rate limit กันอุปกรณ์ที่ firmware พังแล้วยิงรัวจนถล่ม DB
   */
  async canRequest(deviceId: string): Promise<number> {
    if (!this.client) return 0;
    const now = new Date();
    const roundedMinutes = Math.floor(now.getUTCMinutes() / 5) * 5;
    const timeKey = `${now.getUTCFullYear()}${now.getUTCMonth() + 1}${now.getUTCDate()}${now.getUTCHours()}${roundedMinutes}`;
    const key = `ratelimit:${deviceId}:${timeKey}`;
    try {
      const count = await this.client.incr(key);
      if (count === 1) await this.client.expire(key, 300);
      return count;
    } catch (err) {
      // Redis ล่มไม่ควรทำให้ device ส่ง log ไม่ได้ — คืน 0 = ผ่านเสมอ
      this.logger.warn(`Redis canRequest failed for ${deviceId}: ${this.msg(err)}`);
      return 0;
    }
  }

  private msg(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
  }
}
