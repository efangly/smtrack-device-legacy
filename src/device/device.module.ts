import { Module } from '@nestjs/common';
import { DeviceService } from './device.service';
import { DeviceController } from './device.controller';
import { JwtModule } from '@nestjs/jwt';
import { DeviceConsumer } from './device.consumer';

@Module({
  imports: [JwtModule.register({ global: true })],
  controllers: [DeviceController, DeviceConsumer],
  providers: [DeviceService],
})
export class DeviceModule {}
