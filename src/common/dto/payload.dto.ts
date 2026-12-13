import { IsOptional, IsString, MaxLength } from 'class-validator';

export class JwtPayloadDto {
  @IsString()
  @MaxLength(150)
  id: string;

  @IsString()
  @MaxLength(150)
  name: string;

  @IsString()
  @MaxLength(150)
  role: string;

  /** hospital id */
  @IsOptional()
  @IsString()
  @MaxLength(150)
  tenantId?: string;

  /** ward id */
  @IsString({ each: true })
  departmentIds: string[];
}
