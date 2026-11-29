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
      // Redis เป็นแค่ cache — ล่มแล้วระบบยังทำงานต่อได้ (getOrSet จะตกไปเรียก DB เอง)
      // แต่ยังอยากเห็นสถานะใน payload จึงแยกเป็น indicator ของตัวเอง
      () => this.ping('redis', () => this.redis.get('health:ping')),
    ]);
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
