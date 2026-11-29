import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { ScheduleModule } from '@nestjs/schedule';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import configuration, { AppConfig } from './config/configuration';
import { DeviceModule } from './device/device.module';
import { TemplogModule } from './templog/templog.module';
import { DeviceStrategy, JwtStrategy } from './common/strategies';
import { HealthModule } from './health/health.module';
import { RedisModule } from './redis/redis.module';
import { PrismaModule } from './prisma/prisma.module';
import { GraphModule } from './graph/graph.module';
import { BackupModule } from './backup/backup.module';
import { MobileModule } from './mobile/mobile.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [configuration], cache: true }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppConfig>) => ({
        pinoHttp: {
          level: config.get('logLevel', { infer: true }),
          // production = JSON บรรทัดเดียวออก stdout ให้ log collector เก็บไป
          // dev = pretty ให้อ่านด้วยตาได้
          transport:
            config.get('environment', { infer: true }) === 'production'
              ? undefined
              : { target: 'pino-pretty', options: { singleLine: true } },
          // health check ยิงทุก 30 วินาทีจาก Docker — ไม่ต้องมี log ทุกครั้ง
          autoLogging: { ignore: (req) => req.url?.includes('/health') ?? false },
          redact: ['req.headers.authorization', 'req.headers.cookie'],
        },
      }),
    }),
    // ScheduleModule จำเป็นสำหรับ @Cron ของ ArchiveExportService
    ScheduleModule.forRoot(),
    PassportModule,
    PrismaModule,
    RedisModule,
    DeviceModule,
    TemplogModule,
    GraphModule,
    MobileModule,
    BackupModule,
    HealthModule,
  ],
  providers: [JwtStrategy, DeviceStrategy],
})
export class AppModule {}
