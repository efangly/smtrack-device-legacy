import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { RedisService } from './redis.service';
import { AppConfig } from '../config/configuration';

/** พอร์ต 1 ไม่มีใครฟัง = Redis ล่ม */
describe('RedisService เมื่อ Redis ใช้ไม่ได้', () => {
  let service: RedisService;

  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const config = { get: () => 'redis://127.0.0.1:1' } as unknown as ConfigService<AppConfig>;
    service = new RedisService(config);
    service.onModuleInit();
  });

  afterAll(async () => {
    await service.onModuleDestroy();
    jest.restoreAllMocks();
  });

  it('get/set/del ไม่โยน error', async () => {
    await expect(service.get('k')).resolves.toBeNull();
    await expect(service.set('k', 'v', 10)).resolves.toBeUndefined();
    await expect(service.del('k')).resolves.toBeUndefined();
    await expect(service.delByPattern('k*')).resolves.toBeUndefined();
  });

  it('getOrSet ตกไปใช้ factory', async () => {
    await expect(service.getOrSet('k', 10, () => Promise.resolve(42))).resolves.toBe(42);
  });

  it('rate limit ปล่อยผ่าน', async () => {
    await expect(service.canRequest('device')).resolves.toBe(0);
  });

  it('ping โยน error ให้ health รายงานได้', async () => {
    await expect(service.ping()).rejects.toThrow();
  });
});
