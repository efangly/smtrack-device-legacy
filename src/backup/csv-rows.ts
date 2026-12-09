/**
 * นับแถวของ CSV ที่ `COPY ... WITH (FORMAT csv)` สร้าง
 *
 * ช่องข้อความอาจมีขึ้นบรรทัดใหม่อยู่ข้างใน (อยู่ในเครื่องหมาย ") เช่น message ของ alert
 * การนับ '\n' ตรง ๆ จึงได้จำนวนเกินจริง — ต้องนับเฉพาะตัวที่อยู่นอกเครื่องหมายคำพูด
 * `""` (quote ที่ escape) สลับสถานะสองครั้งจึงไม่กระทบผล และสถานะข้ามรอยต่อของ chunk ได้
 */
export class CsvRowCounter {
  /** จำนวนบรรทัดที่จบด้วย '\n' นอกเครื่องหมายคำพูด (รวมบรรทัด header) */
  lines = 0;
  private inQuotes = false;

  write(chunk: Uint8Array): void {
    for (const byte of chunk) {
      if (byte === 0x22) this.inQuotes = !this.inQuotes;
      else if (byte === 0x0a && !this.inQuotes) this.lines++;
    }
  }
}
