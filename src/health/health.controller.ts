import { Controller, Get } from '@nestjs/common';
import { HealthCheck, HealthCheckService, HealthIndicatorService } from '@nestjs/terminus';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipInterceptor } from '../common/decorators/skip-interceptor.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

/**
 * ของเดิมเรียก `check([])` — ไม่มี indicator สักตัว จึงตอบ ok เสมอแม้ DB จะล่ม
 * ผลคือ Docker/K8s เข้าใจว่า container ยังดีอยู่และไม่ยอม restart ให้
 */
@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly indicator: HealthIndicatorService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Get()
  @HealthCheck()
  @SkipInterceptor()
  @ApiOperation({ summary: 'สถานะการเชื่อมต่อ database และ redis' })
  check() {
    return this.health.check([
      () => this.ping('database', () => this.prisma.$queryRaw`SELECT 1`),
      // Redis เป็นแค่ cache — ล่มแล้วระบบยังทำงานต่อได้ จึงรายงานใน payload อย่างเดียว
      // ห้ามทำให้ health ตก ไม่งั้น k8s จะถอด pod ออกและ restart ทั้งที่ยังให้บริการได้
      () => this.optional('redis', () => this.redis.ping()),
    ]);
  }

  private async optional(key: string, probe: () => Promise<unknown>) {
    const check = this.indicator.check(key);
    try {
      await probe();
      return check.up({ available: true });
    } catch (err) {
      return check.up({
        available: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async ping(key: string, probe: () => Promise<unknown>) {
    const check = this.indicator.check(key);
    try {
      await probe();
      return check.up();
    } catch (err) {
      return check.down({ message: err instanceof Error ? err.message : String(err) });
    }
  }
}
