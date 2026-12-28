import { Module } from '@nestjs/common';
import { TemplogService } from './templog.service';
import { TemplogController } from './templog.controller';
import { AlertPushService } from '../push/alert-push.service';

@Module({
  controllers: [TemplogController],
  providers: [TemplogService, AlertPushService],
})
export class TemplogModule {}
