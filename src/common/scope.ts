import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '../generated/prisma/client';
import { JwtPayloadDto } from './dto';

/** role ที่เห็นทุกวอร์ดในโรงพยาบาล (tenant) ของตัวเอง — ตรงกับ service `/log` */
const TENANT_ROLES = ['ADMIN', 'LEGACY_ADMIN'];

export interface DeviceScope {
  /** `null` = ไม่จำกัด (SUPER เท่านั้น) */
  where: Prisma.DevicesWhereInput | null;
  /** ส่วนของ cache key — ผู้ใช้ที่ scope ต่างกันต้องไม่ใช้ cache ร่วมกัน */
  key: string;
}

/**
 * อุปกรณ์ที่ผู้ใช้เห็นได้ ปฏิเสธเป็นค่าเริ่มต้น: role ที่ไม่รู้จักถือเป็นผู้ใช้ทั่วไป
 * และไม่มี tenant/department = ไม่เห็นอะไรเลย
 *
 * id ของ hospital/ward เดิมตรงกับ tenant/department ของ auth v2 (auth ADR 0003)
 */
export function deviceScope(user: JwtPayloadDto): DeviceScope {
  if (user.role === 'SUPER') return { where: null, key: 'all' };
  if (user.role === 'SERVICE') {
    return { where: { NOT: { hospital: 'HID-DEVELOPMENT' } }, key: 'service' };
  }
  // ห้ามส่ง `hospital: undefined` ให้ Prisma — จะกลายเป็นไม่กรองเลย
  if (TENANT_ROLES.includes(user.role) && user.tenantId) {
    return { where: { hospital: user.tenantId }, key: `hospital:${user.tenantId}` };
  }
  const wards = TENANT_ROLES.includes(user.role) ? [] : [...user.departmentIds].sort();
  return { where: { ward: { in: wards } }, key: `wards:${wards.join(',')}` };
}

/** เงื่อนไขสิทธิ์สำหรับ query ตาราง TempLogs (กรองผ่านอุปกรณ์เจ้าของ log) */
export function templogScope(user: JwtPayloadDto): {
  where: Prisma.TempLogsWhereInput;
  key: string;
} {
  const { where, key } = deviceScope(user);
  return { where: where ? { device: where } : {}, key };
}

/** สำหรับ route ที่ระบุเครื่องตรง ๆ — นอกสิทธิ์ตอบ 404 เหมือนไม่มีอยู่ */
export async function assertDeviceVisible(
  prisma: PrismaService,
  sn: string,
  user: JwtPayloadDto,
): Promise<void> {
  const { where } = deviceScope(user);
  if (!where) return;
  const device = await prisma.devices.findFirst({
    where: { AND: [{ sn }, where] },
    select: { id: true },
  });
  if (!device) throw new NotFoundException('Device not found');
}
