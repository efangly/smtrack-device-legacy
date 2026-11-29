/**
 * โซนเวลาที่ข้อมูลในคอลัมน์เวลาถูกเก็บไว้ — เป็นส่วนหนึ่งของ data contract ไม่ใช่ค่า config
 *
 * `dateFormat()` (src/common/utils/date.util.ts) เอา local wall-clock มาแปะ 'Z' แล้ว parse
 * เมื่อ process ตั้ง TZ=Asia/Bangkok (ดู Dockerfile) คอลัมน์ `"createdAt"` ซึ่งเป็น
 * `timestamp without time zone` จึงเก็บ **เวลาไทย** ไว้ ไม่ใช่ UTC จริง
 *
 * ⚠️ เวลาจะเทียบ "ตอนนี้" ใน raw SQL ต้องใช้ `NOW() AT TIME ZONE '<ค่านี้>'` เสมอ
 * ห้ามใช้ `NOW()` เปล่า ๆ (เป็น timestamptz จะถูก cast ตามโซนของ DB server)
 * และห้ามใช้ `AT TIME ZONE 'UTC'` (โปรเจค backend ใช้แบบนั้นถูกแล้วเพราะเก็บ UTC จริง
 * แต่ที่นี่จะเพี้ยนไป 7 ชั่วโมง)
 *
 * ค่านี้ต้องตรงกับ `ENV TZ` ใน Dockerfile เสมอ
 */
export const DATA_TIMEZONE = 'Asia/Bangkok';

/** นิพจน์ SQL ของ "ตอนนี้" ในหน่วยเดียวกับที่คอลัมน์เวลาเก็บไว้ */
export const SQL_NOW = `(NOW() AT TIME ZONE '${DATA_TIMEZONE}')`;
