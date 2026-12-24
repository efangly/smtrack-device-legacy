import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtAuthGuard } from './jwt.guard';

describe('JwtAuthGuard', () => {
  const guard = new JwtAuthGuard();
  const run = (user: unknown) => guard.handleRequest(null, user, undefined, undefined);

  it('refuses guests', () => {
    expect(() => run({ role: 'GUEST' })).toThrow(ForbiddenException);
  });

  it('keeps other roles and unauthenticated behaviour', () => {
    expect(run({ role: 'LEGACY_USER' })).toEqual({ role: 'LEGACY_USER' });
    expect(() => run(false)).toThrow(UnauthorizedException);
  });
});
