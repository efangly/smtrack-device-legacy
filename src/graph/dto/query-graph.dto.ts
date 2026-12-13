import { IsNotEmpty, IsString, Matches, ValidateBy } from 'class-validator';
import { isRealDate } from '../../common/utils';

/**
 * `filter` รับได้ 2 แบบ (คงรูปแบบเดิมของ API ไว้ ไม่ให้ client ต้องแก้):
 *   - preset: `day` | `week` | `month`
 *   - ช่วงวันที่: `YYYY-MM-DD,YYYY-MM-DD`
 *
 * ของเดิมไม่ validate อะไรเลย แล้วเอา string ไปต่อลง Flux query ตรง ๆ — พอย้ายมา SQL
 * ต้องกันตั้งแต่ขาเข้า (ถึงชั้น query จะ parameterized แล้วก็ตาม) และให้ error ที่อ่านรู้เรื่อง
 */
export const GRAPH_FILTER_PATTERN = /^(day|week|month|\d{4}-\d{2}-\d{2},\d{4}-\d{2}-\d{2})$/;

/** ค่าที่หน้าตาเป็นวันที่ต้องมีจริง ไม่งั้น Postgres โยน error กลายเป็น 500 */
const HasRealDates = () =>
  ValidateBy({
    name: 'hasRealDates',
    validator: {
      validate: (value) =>
        typeof value === 'string' &&
        value.split(',').every((part) => !part.includes('-') || isRealDate(part)),
      defaultMessage: () => 'date does not exist',
    },
  });

export class QueryGraphDto {
  @IsString()
  @IsNotEmpty({ message: 'Invalid sn' })
  sn: string;

  @IsString()
  @HasRealDates()
  @Matches(GRAPH_FILTER_PATTERN, {
    message: 'filter must be one of: day, week, month, or "YYYY-MM-DD,YYYY-MM-DD"',
  })
  filter: string;
}

export class QueryDailyDto {
  @HasRealDates()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date: string;
}
