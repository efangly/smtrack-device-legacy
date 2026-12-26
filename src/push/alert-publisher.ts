import { connect, type ChannelModel, type ConfirmChannel } from 'amqplib';
import type { AlertMessage } from './alert-message';
import type { PushConfig } from './push-config';

/** broker ที่ค้าง (เช่น memory alarm) ต้องไม่ทำให้ตัว sync หยุดตามไปด้วย */
export const PUBLISH_TIMEOUT_MS = 10_000;

interface Link {
  connection: ChannelModel;
  channel: ConfirmChannel;
}

async function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('RabbitMQ publish timed out')), PUBLISH_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer!);
  }
}

/** publish เข้าคิวของ fcm-service โดยรอ broker ยืนยัน ต่อใหม่เองในครั้งถัดไปเมื่อหลุดหรือพลาด */
export class AlertPublisher {
  private link: Promise<Link> | null = null;

  constructor(private readonly config: PushConfig) {}

  async publish(messages: AlertMessage[]): Promise<void> {
    if (!messages.length) return;
    try {
      await withTimeout(this.send(messages));
    } catch (err) {
      void this.close();
      throw err;
    }
  }

  async close(): Promise<void> {
    const link = this.link;
    this.link = null;
    await link?.then(({ connection }) => connection.close()).catch(() => undefined);
  }

  private async send(messages: AlertMessage[]): Promise<void> {
    const { channel } = await this.current();
    for (const message of messages) {
      channel.sendToQueue(this.config.queue, Buffer.from(JSON.stringify(message)), {
        persistent: true,
        contentType: 'application/json',
      });
    }
    await channel.waitForConfirms();
  }

  private current(): Promise<Link> {
    if (this.link) return this.link;
    const link = this.open();
    this.link = link;
    // เทียบกับ link ของตัวเอง: event ที่มาช้าจาก connection เก่าต้องไม่ปิดตัวใหม่
    const drop = () => {
      if (this.link === link) void this.close();
    };
    link.then(({ connection, channel }) => {
      connection.on('close', drop);
      channel.on('close', drop);
    }, drop);
    return link;
  }

  private async open(): Promise<Link> {
    const connection = await connect(this.config.url, { timeout: PUBLISH_TIMEOUT_MS });
    // ไม่มี listener = event 'error' ทำให้ process ตาย
    connection.on('error', () => undefined);
    const channel = await connection.createConfirmChannel();
    channel.on('error', () => undefined);
    // ต้องประกาศตรงกับ fcm-service และ backend: durable ไม่มี argument
    await channel.assertQueue(this.config.queue, { durable: true });
    return { connection, channel };
  }
}
