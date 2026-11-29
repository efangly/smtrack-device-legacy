import { IsNotEmpty, IsString, Matches } from 'class-validator';

/**
 * `filter` รับได้ 2 แบบ (คงรูปแบบเดิมของ API ไว้ ไม่ให้ client ต้องแก้):
 *   - preset: `day` | `week` | `month`
 *   - ช่วงวันที่: `YYYY-MM-DD,YYYY-MM-DD`
 *
 * ของเดิมไม่ validate อะไรเลย แล้วเอา string ไปต่อลง Flux query ตรง ๆ — พอย้ายมา SQL
 * ต้องกันตั้งแต่ขาเข้า (ถึงชั้น query จะ parameterized แล้วก็ตาม) และให้ error ที่อ่านรู้เรื่อง
 */
export const GRAPH_FILTER_PATTERN = /^(day|week|month|\d{4}-\d{2}-\d{2},\d{4}-\d{2}-\d{2})$/;

export class QueryGraphDto {
  @IsString()
  @IsNotEmpty({ message: 'Invalid sn' })
  sn: string;

  @IsString()
  @Matches(GRAPH_FILTER_PATTERN, {
    message: 'filter must be one of: day, week, month, or "YYYY-MM-DD,YYYY-MM-DD"',
  })
  filter: string;
}

export class QueryDailyDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date: string;
}
