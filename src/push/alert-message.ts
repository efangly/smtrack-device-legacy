/** pattern ที่ `fcm-service` รับ (internal/message/message.go) */
export const FCM_PUSH_PATTERN = 'fcm-push';

const FALLBACK_TEXT = 'แจ้งเตือนจากอุปกรณ์';

export interface AlertSource {
  id: string;
  sn: string;
  message: string | null;
  probe: string | null;
  name: string | null;
  hospital: string | null;
  ward: string | null;
}

export interface AlertMessage {
  pattern: typeof FCM_PUSH_PATTERN;
  data: {
    serial: string;
    deviceName?: string;
    tenantId?: string;
    departmentId?: string;
    notification: { title: string; body: string };
    data: Record<string, string>;
  };
}

/**
 * id ของ hospital/ward เดิมคือ tenant/department ของ auth v2 จึงเข้า topic ชุดเดียวกับ SMtrack
 *
 * `title` ของ fcm-service คือรหัสข้อความของกล่อง SMtrack ส่วน TMS ส่งประโยคมาเอง service
 * ไม่รู้จักรหัสจึงแสดง `body` ตามเดิม
 */
export function alertMessage(alert: AlertSource): AlertMessage {
  const text = alert.message?.trim() || FALLBACK_TEXT;
  return {
    pattern: FCM_PUSH_PATTERN,
    data: {
      serial: alert.sn,
      deviceName: alert.name || undefined,
      tenantId: alert.hospital || undefined,
      departmentId: alert.ward || undefined,
      notification: { title: text, body: text },
      // FCM data รับเฉพาะ string
      data: {
        serial: alert.sn,
        notificationId: alert.id,
        product: 'legacy',
        ...(alert.probe ? { probe: alert.probe } : {}),
      },
    },
  };
}
