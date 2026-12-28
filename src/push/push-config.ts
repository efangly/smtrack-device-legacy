export interface PushConfig {
  url: string;
  queue: string;
}

/**
 * ค่าของการส่ง alert ไป `fcm-service` ใช้ร่วมกันทั้ง API และ CLI legacy-sync — `null` = ปิดอยู่
 *
 * ใช้ `NOTIFICATION_RABBITMQ_URL` แยกจาก `RABBITMQ_URL` โดยตั้งใจ: ตั้งตัวหลังแล้ว API จะ
 * consume `onlinestatus` ด้วย ซึ่งช่วงรันคู่ขนานจะแย่ง message ของระบบเก่า
 */
export function pushConfig(env: NodeJS.ProcessEnv): PushConfig | null {
  if (env.NOTIFICATION_PUSH_ENABLED !== 'true') return null;
  const url = env.NOTIFICATION_RABBITMQ_URL;
  if (!url) {
    throw new Error('NOTIFICATION_RABBITMQ_URL is required when NOTIFICATION_PUSH_ENABLED=true');
  }
  return { url, queue: env.RABBITMQ_FCM_QUEUE || 'fcm_notification_queue' };
}
