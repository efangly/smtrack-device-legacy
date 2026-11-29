import { Controller, Logger } from '@nestjs/common';
import { Ctx, EventPattern, Payload, RmqContext } from '@nestjs/microservices';
import { DeviceService } from './device.service';
import { OnlineDto } from './dto/online.dto';

/**
 * ทางเข้าฝั่ง RabbitMQ ตัวเดียวที่เหลืออยู่ — broker ภายนอกยิง event `onlinestatus`
 * เข้ามาบอกว่าอุปกรณ์ต่อ/หลุด (คิวชื่อ tms_queue ตั้งค่าใน main.ts)
 *
 * แยกออกจาก DeviceController เพราะคนละ transport กันคนละเรื่อง: อันนั้น HTTP + guard,
 * อันนี้ AMQP ที่ต้อง ack/nack เอง การรวมไว้ไฟล์เดียวทำให้ guard/interceptor ที่ประกาศ
 * ระดับ class ไปโดน handler ของ queue ด้วยโดยไม่ตั้งใจ
 */
@Controller()
export class DeviceConsumer {
  private readonly logger = new Logger(DeviceConsumer.name);

  constructor(private readonly deviceService: DeviceService) {}

  @EventPattern('onlinestatus')
  async onlineStatus(@Payload() data: OnlineDto, @Ctx() context: RmqContext): Promise<void> {
    const channel = context.getChannelRef();
    const message = context.getMessage();

    try {
      await this.deviceService.handleOnlineStatus(data);
      channel.ack(message);
    } catch (err) {
      this.logger.error(
        `onlinestatus failed for ${data?.id}: ${err instanceof Error ? err.message : String(err)}`,
        err instanceof Error ? err.stack : undefined,
      );
      // nack แบบไม่ requeue — ถ้า requeue ข้อความพิษจะวนไม่รู้จบ
      // production ควรผูก dead letter queue ไว้กับ tms_queue เพื่อไม่ให้ event หายเงียบ
      channel.nack(message, false, false);
    }
  }
}
