import { ValidationPipe } from '@nestjs/common';
import { UpdateDeviceDto } from './update-device.dto';

describe('UpdateDeviceDto', () => {
  it('ทิ้ง field ที่ห้ามแก้', async () => {
    const pipe = new ValidationPipe({ transform: true, whitelist: true });
    const result = await pipe.transform(
      { name: 'ตู้ 1', id: 'x', sn: 'x', seq: 9, token: 'x', createdAt: '2026-01-01' },
      { type: 'body', metatype: UpdateDeviceDto },
    );

    expect({ ...result }).toEqual({ name: 'ตู้ 1' });
  });
});
