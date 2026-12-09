import { IsString, MaxLength, IsOptional, IsNumber, IsNotEmpty } from 'class-validator';

export class OnlineDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  id: string;

  @IsNotEmpty()
  @IsString()
  @MaxLength(100)
  status: string;

  @IsOptional()
  @IsNumber()
  ts: number;
}
