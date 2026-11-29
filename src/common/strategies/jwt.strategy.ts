import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { AppConfig } from '../../config/configuration';
import { JwtPayloadDto } from '../dto';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(config: ConfigService<AppConfig>) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: config.get('jwtSecret', { infer: true })!,
      ignoreExpiration: false,
    });
  }

  async validate(payload: any): Promise<JwtPayloadDto> {
    return {
      id: payload.id,
      name: payload.name,
      role: payload.role,
      hosId: payload.hosId,
      wardId: payload.wardId,
    };
  }
}
