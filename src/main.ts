import { NestFactory, Reflector } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { Logger as PinoLogger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { AppConfig } from './config/configuration';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(PinoLogger));

  const config = app.get(ConfigService<AppConfig>);
  const reflector = app.get(Reflector);

  app.enableCors({ origin: config.get('corsOrigins', { infer: true }) });
  // transform: true จำเป็นสำหรับ @Transform/@Type ใน DTO (ของเดิมมีแต่ whitelist)
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
  app.useGlobalInterceptors(new ResponseInterceptor(reflector));
  app.useGlobalFilters(new AllExceptionsFilter());
  app.setGlobalPrefix('legacy');

  if (config.get('environment', { infer: true }) !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('SMtrack legacy device service')
      .setDescription('Device / templog / graph / archive API')
      .setVersion('0.1.0')
      .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'jwt')
      .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'device')
      .build();
    SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, swaggerConfig));
  }

  // ทางเข้า RabbitMQ ที่เหลืออยู่ทางเดียว: event `onlinestatus` -> DeviceConsumer
  // (producer templog_queue/backup_queue ถูกตัดออกแล้ว — log เขียนลง TimescaleDB ตรง ๆ)
  // ถ้าไม่ตั้ง RABBITMQ_URL ก็ข้ามไปเลย ให้ dev รัน service ได้โดยไม่ต้องมี broker
  const rabbitUrl = config.get('rabbitmq.url', { infer: true });
  if (rabbitUrl) {
    app.connectMicroservice<MicroserviceOptions>({
      transport: Transport.RMQ,
      options: {
        urls: [rabbitUrl],
        queue: config.get('rabbitmq.deviceQueue', { infer: true }),
        queueOptions: { durable: true },
        noAck: false,
        prefetchCount: 1,
      },
    });
    await app.startAllMicroservices();
  } else {
    new Logger('Bootstrap').warn('RABBITMQ_URL not set — onlinestatus consumer disabled');
  }

  const port = config.get('port', { infer: true })!;
  await app.listen(port);
  new Logger('Bootstrap').log(`Listening on :${port}/legacy`);
}
void bootstrap();
