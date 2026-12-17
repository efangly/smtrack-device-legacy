import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { AppConfig } from '../../config/configuration';
import { JwtPayloadDto } from '../dto';
import { assertProductEnabled } from '../product-access';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(config: ConfigService<AppConfig>) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: config.get('jwtSecret', { infer: true })!,
      ignoreExpiration: false,
    });
  }

  /** รับเฉพาะ access token ของ auth v2 — ระบบ v1 ปิดใช้งานเมื่อเปิด v2 */
  async validate(payload: any): Promise<JwtPayloadDto> {
    if (payload.typ !== 'access') throw new UnauthorizedException();
    assertProductEnabled(payload.products);
    return {
      id: payload.id,
      name: payload.name,
      role: payload.role,
      tenantId: payload.tenantId,
      departmentIds: payload.departmentIds ?? [],
    };
  }
}
