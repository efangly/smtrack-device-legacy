import { OmitType, PartialType } from '@nestjs/mapped-types';
import { CreateDeviceDto } from './create-device.dto';

/** ตัวตนของเครื่องและ token แก้ผ่าน API ไม่ได้ — ValidationPipe (whitelist) ตัด field ที่ตัดออกทิ้ง */
export class UpdateDeviceDto extends PartialType(
  OmitType(CreateDeviceDto, ['id', 'sn', 'seq', 'token', 'createdAt'] as const),
) {}
