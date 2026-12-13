import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../../config/configuration';
import { JwtStrategy } from './jwt.strategy';

const strategy = new JwtStrategy({
  get: () => 'secret',
} as unknown as ConfigService<AppConfig>);

describe('JwtStrategy.validate', () => {
  it('อ่าน claim ของ auth v2', async () => {
    await expect(
      strategy.validate({
        id: 'u',
        name: 'n',
        role: 'USER',
        typ: 'access',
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
});
