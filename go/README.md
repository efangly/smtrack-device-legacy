# smtrack-legacy-backend (Go)

การเขียน `legacy_backend` ใหม่ด้วย Go Fiber v3 + GORM โครง hexagonal แบบเดียวกับ `auth` และ `backend`
API ตอบเหมือน NestJS ใน `../src` ทุกอย่าง ระบบจริง (`smtrack-legacy-v2-backend`) รัน Go ตั้งแต่ 31 ธ.ค. 2026

## คำสั่ง

```bash
go test ./...                 # ไม่ต้องมี service ภายนอก
go vet ./... && gofmt -l .    # gofmt ต้องไม่พิมพ์อะไร
go build -o bin/ ./cmd/...    # server, migrate, archive-job
```

`server` อ่าน env ชื่อเดียวกับ NestJS (`../.env.example`) และโหลด `.env` ถ้ามี
`migrate` และ `archive-job` ไม่โหลด `.env`

## โครง

| ที่ | หน้าที่ |
|---|---|
| `internal/core/{domain,ports,services}` | กติกาธุรกิจ ไม่ import framework หรือ driver และ domain ไม่มี struct tag (`internal/arch_test.go`) |
| `internal/adapters/driving/{http,rabbitmq}` | REST และ consumer `onlinestatus` |
| `internal/adapters/driven/*` | database, cache, messaging, storage, security, notify |
| `migrations/` | goose หนึ่งไฟล์ต่อหนึ่ง Prisma migration (test บังคับให้ตรงกัน) |

## กติกาที่ต้องรู้

- `createdAt` / `updatedAt` เก็บ **เวลาไทย** ติดป้าย `Z` ไม่มีเศษวินาที ใช้ `domain.Stored()` จุดเดียว
- ห้าม GORM `AutoMigrate` และห้ามเปลี่ยน schema จนกว่าจะ cutover
- query ที่อ่านอุปกรณ์หรือ log ของผู้ใช้ต้องผ่าน `actor.Scope()` และใส่ scope ใน cache key
- ข้อความ error และกติกา validation ตรงกับ NestJS (รวมรหัส `P2002`/`P2003`/`P2025`) client เห็นข้อความเหล่านี้อยู่
- error ที่ไม่ใช่ `domain.Error` ตอบ 500 `Internal server error` เสมอ

## ที่ต่างจาก NestJS

- ไม่มี `traceStack` ใน error ตอน development
- ไม่มี header `ETag` / `X-Powered-By`
- `/docs` เสิร์ฟไฟล์ `openapi.json` ที่ export จาก NestJS ไม่ได้สร้างจากโค้ด
- ข้อความของ body ที่ parse ไม่ได้เป็น `Invalid JSON body` (สถานะ 400 เท่าเดิม)

## Deploy และ rollback

CI build image จาก `go/` เมื่อ push `main` แล้วเขียน tag ลง gitops `smtrack-legacy-v2/kustomization.yaml`
Argo CD ยังไม่ได้ดูแล service นี้ จึงต้อง `kubectl set image` เอง
CronJob archive และ migrate job (`archive.yaml`, `migrate-job.yaml`) apply เอง tag ไม่ถูกอัปเดตอัตโนมัติ

Rollback ก่อน cutover: `set image` กลับเป็น `siamatic/tms-backend:api-7fb9859` (NestJS ตัวสุดท้าย)
แล้วล้าง cache เฉพาะ prefix `device_legacy*`, `templog*`, `mobile-templog*`, `legacy-ward*` (**ห้าม FLUSHALL**)
รูปแบบค่าใน cache ของสองระบบต่างกัน DB เดียวกันและ schema ไม่เปลี่ยน
