import { ForbiddenException, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  handleRequest<TUser = any>(err: any, user: any, info: any, context: any, status?: any): TUser {
    const authenticated = super.handleRequest(err, user, info, context, status);
    // Anyone can self-register as a GUEST, and the guest ward has no legacy devices.
    if (user?.role === 'GUEST') {
      throw new ForbiddenException('Guest accounts cannot access legacy devices');
    }
    return authenticated as TUser;
  }
}
