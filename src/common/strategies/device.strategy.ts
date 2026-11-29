import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { AppConfig } from '../../config/configuration';
import { DevicePayloadDto } from '../dto';

@Injectable()
export class DeviceStrategy extends PassportStrategy(Strategy, 'device-jwt') {
  constructor(config: ConfigService<AppConfig>) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: config.get('deviceSecret', { infer: true })!,
      ignoreExpiration: false,
    });
  }

  async validate(payload: any): Promise<DevicePayloadDto> {
    return { id: payload.sn, hosId: payload.hospital, wardId: payload.ward };
  }
}
