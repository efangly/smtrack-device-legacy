import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../../config/configuration';
import { JwtStrategy } from './jwt.strategy';

const strategy = new JwtStrategy({
  get: () => 'secret',
} as unknown as ConfigService<AppConfig>);

describe('JwtStrategy.validate', () => {
  const claims = { id: 'u', name: 'n', role: 'ADMIN', tenantId: 'HID-A', typ: 'access' };

  it('อ่าน claim ของ auth v2', async () => {
    await expect(
      strategy.validate({
        id: 'u',
        name: 'n',
        role: 'USER',
        typ: 'access',
        products: ['legacy'],
        tenantId: 'HID-A',
        departmentIds: ['WID-A1'],
      }),
    ).resolves.toMatchObject({ tenantId: 'HID-A', departmentIds: ['WID-A1'] });
  });

  it.each([
    ['refresh token', { typ: 'refresh', role: 'SUPER' }],
    ['token v1', { role: 'SUPER', hosId: 'HID-A', wardId: 'WID-A1' }],
  ])('ไม่รับ %s', async (_name, payload) => {
    await expect(strategy.validate(payload)).rejects.toThrow(UnauthorizedException);
  });

  it('ปฏิเสธ token ที่ไม่มี claim products ด้วย 401 เพื่อให้ client refresh', async () => {
    await expect(strategy.validate({ ...claims, products: undefined })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it.each([[[]], [['smtrack']]])(
    '403 เมื่อ tenant ไม่ได้เปิด product นี้ (%j)',
    async (products) => {
      await expect(strategy.validate({ ...claims, products })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    },
  );
});
