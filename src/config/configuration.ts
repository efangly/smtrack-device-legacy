export interface AppConfig {
  port: number;
  corsOrigins: string[] | boolean;
  databaseUrl: string;
  redisUrl: string;
  rabbitmq: {
    url: string;
    deviceQueue: string;
  };
  jwtSecret: string;
  deviceSecret: string;
  /** ปล่อยว่าง = ไม่แจ้ง Slack ตอน device ยิงเกิน rate limit */
  slackWebhook?: string;
  archive: {
    /** ต้องตรงกับ add_retention_policy ใน DB (ฐาน legacy ตั้งไว้ 60 วัน) */
    retentionDays: number;
    s3: {
      /** ไม่ตั้ง = คุยกับ AWS S3 จริง; ตั้ง = MinIO/S3-compatible */
      endpoint?: string;
      accessKey: string;
      secretKey: string;
      bucket: string;
      forcePathStyle: boolean;
      region: string;
    };
  };
  environment: string;
  logLevel: string;
}

export default (): AppConfig => ({
  port: parseInt(process.env.PORT ?? '8080', 10),
  // CORS_ORIGIN ว่าง = เปิดรับทุก origin (สะดวกตอน dev), ใส่เป็น comma-separated list เพื่อจำกัดตอน prod
  corsOrigins: process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',').map((o) => o.trim())
    : true,
  databaseUrl: process.env.DATABASE_URL ?? '',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  rabbitmq: {
    // ไม่มี fallback เป็น credential จริงโดยเด็ดขาด — ของเดิม hardcode URL production
    // พร้อมรหัสผ่านไว้ใน rabbitmq.module.ts ทำให้ dev เผลอยิงเข้า production ได้
    url: process.env.RABBITMQ_URL ?? '',
    deviceQueue: process.env.RABBITMQ_DEVICE_QUEUE ?? 'tms_queue',
  },
  jwtSecret: process.env.JWT_SECRET ?? '',
  deviceSecret: process.env.DEVICE_SECRET ?? '',
  slackWebhook: process.env.SLACK_WEBHOOK || undefined,
  archive: {
    retentionDays: parseInt(process.env.ARCHIVE_RETENTION_DAYS ?? '60', 10),
    s3: {
      endpoint: process.env.ARCHIVE_S3_ENDPOINT || undefined,
      accessKey: process.env.ARCHIVE_S3_ACCESS_KEY ?? '',
      secretKey: process.env.ARCHIVE_S3_SECRET_KEY ?? '',
      bucket: process.env.ARCHIVE_S3_BUCKET ?? 'smtrack-legacy-archive',
      forcePathStyle: process.env.ARCHIVE_S3_FORCE_PATH_STYLE === 'true',
      region: process.env.ARCHIVE_S3_REGION ?? 'us-east-1',
    },
  },
  environment: process.env.NODE_ENV ?? 'development',
  logLevel: process.env.LOG_LEVEL ?? 'info',
});
