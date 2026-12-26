import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { alertMessage } from './alert-message';
import { AlertPublisher } from './alert-publisher';
import { errorText } from './error-text';
import { pushConfig } from './push-config';

export interface AlertLog {
  id: string;
  mcuId: string;
  message: string | null;
  probe: string | null;
}

/** ส่ง alert ที่กล่องยิงเข้า API โดยตรง (หลัง cutover) ช่วงรันคู่ขนานตัว legacy-sync เป็นคนส่ง */
@Injectable()
export class AlertPushService implements OnModuleDestroy {
  private readonly logger = new Logger(AlertPushService.name);
  private readonly publisher: AlertPublisher | null;

  constructor(private readonly prisma: PrismaService) {
    const config = pushConfig(process.env);
    this.publisher = config && new AlertPublisher(config);
  }

  /** best-effort: ไม่ throw เพราะ log ถูกบันทึกแล้ว กล่องต้องได้คำตอบว่าสำเร็จ */
  async notify(log: AlertLog): Promise<void> {
    if (!this.publisher) return;
    try {
      // ที่ติดตั้งอ่านจาก DB ไม่ใช้ claim ใน token ของกล่อง ซึ่งไม่เปลี่ยนตามเมื่อย้ายเครื่อง
      const device = await this.prisma.devices.findUnique({
        where: { sn: log.mcuId },
        select: { name: true, hospital: true, ward: true },
      });
      if (!device) return;
      await this.publisher.publish([
        alertMessage({
          id: log.id,
          sn: log.mcuId,
          message: log.message,
          probe: log.probe,
          ...device,
        }),
      ]);
    } catch (err) {
      this.logger.error(`alert push failed for ${log.mcuId}: ${errorText(err)}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.publisher?.close();
  }
}
