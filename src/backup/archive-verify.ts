import { createHash } from 'node:crypto';
import { createGunzip } from 'node:zlib';
import { CsvRowCounter } from './csv-rows';
import { ObjectStorageService } from './object-storage.service';

/**
 * อ่านไฟล์ archive กลับจาก storage จริง แล้วเทียบ sha256 (ของ CSV ก่อน gzip) และจำนวนแถว
 * ใช้ก่อนเชื่อว่าสำเนามีอยู่จริง ไม่ใช่แค่เชื่อ metadata ที่เขียนไว้
 */
export async function verifyStoredFile(
  storage: ObjectStorageService,
  key: string,
  expected: { rowCount: number; sha256: string },
): Promise<boolean> {
  const hash = createHash('sha256');
  const counter = new CsvRowCounter();
  const gunzip = createGunzip();
  (await storage.getStream(key)).pipe(gunzip);
  for await (const chunk of gunzip as AsyncIterable<Buffer>) {
    hash.update(chunk);
    counter.write(chunk);
  }
  return hash.digest('hex') === expected.sha256 && counter.lines - 1 === expected.rowCount;
}
