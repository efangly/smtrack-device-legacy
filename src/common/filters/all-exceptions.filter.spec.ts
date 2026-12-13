import { ArgumentsHost, BadRequestException, Logger } from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter';

function run(exception: unknown) {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => ({ method: 'GET', url: '/x' }),
    }),
  } as unknown as ArgumentsHost;
  new AllExceptionsFilter().catch(exception, host);
  return { status: status.mock.calls[0][0], body: json.mock.calls[0][0] };
}

describe('AllExceptionsFilter', () => {
  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });
  afterAll(() => jest.restoreAllMocks());

  it('ไม่ส่งรายละเอียดภายในของ error 500 ให้ client', () => {
    const { status, body } = run(new Error('Invalid prisma.devices.findMany() invocation'));

    expect(status).toBe(500);
    expect(body.message).toBe('Internal server error');
  });

  it('ข้อความของ error 4xx ยังส่งเหมือนเดิม', () => {
    expect(run(new BadRequestException('Invalid filter')).body.message).toBe('Invalid filter');
  });
});
