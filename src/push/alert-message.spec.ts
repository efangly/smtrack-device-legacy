import { alertMessage } from './alert-message';
import { pushConfig } from './push-config';

const source = {
  id: 'log-1',
  sn: 'SN-001',
  message: ' Door is open. ',
  probe: 'probe-1',
  name: 'ตู้ยา',
  hospital: 'HID-1',
  ward: 'WID-1',
};

describe('alertMessage', () => {
  it('ได้ envelope ที่ fcm-service รับ', () => {
    expect(alertMessage(source)).toEqual({
      pattern: 'fcm-push',
      data: {
        serial: 'SN-001',
        deviceName: 'ตู้ยา',
        tenantId: 'HID-1',
        departmentId: 'WID-1',
        notification: { title: 'Door is open.', body: 'Door is open.' },
        data: { serial: 'SN-001', notificationId: 'log-1', product: 'legacy', probe: 'probe-1' },
      },
    });
  });

  it('ไม่มีข้อความหรือ probe ก็ยังส่งได้ (title ว่างจะเข้า DLQ)', () => {
    const { data } = alertMessage({ ...source, message: '  ', probe: null });

    expect(data.notification.title).toBe('แจ้งเตือนจากอุปกรณ์');
    expect(data.data).not.toHaveProperty('probe');
  });
});

describe('pushConfig', () => {
  it('ปิดเป็นค่าเริ่มต้น', () => {
    expect(pushConfig({ NOTIFICATION_RABBITMQ_URL: 'amqp://x' })).toBeNull();
  });

  it('เปิดแล้วต้องมี URL', () => {
    expect(() => pushConfig({ NOTIFICATION_PUSH_ENABLED: 'true' })).toThrow();
  });
});
