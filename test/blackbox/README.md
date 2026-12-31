# Contract test

ยิง server ที่รันอยู่ผ่าน HTTP และ RabbitMQ แล้วเทียบกับ golden ใน `__snapshots__/` ที่เก็บจาก NestJS
ใช้วัดว่า `go/` ตอบเหมือนเดิม

```bash
npm ci && npx prisma generate && npm run build
test/blackbox/run.sh                                     # NestJS

(cd go && go build -o bin/ ./cmd/...)
SERVER_CMD="$PWD/go/bin/server" test/blackbox/run.sh     # Go
```

ต้องมี Docker compose ของชุดทดสอบ (`smtrack-legacy-blackbox`) ใช้ port คนละชุดกับของ dev
ปิดด้วย `docker compose -f test/blackbox/docker-compose.yml down -v`

env ทั้งหมดอยู่ใน `env.sh` และ server รันจากโฟลเดอร์ว่าง จึงไม่อ่าน `.env` ของ repo

`UPDATE_GOLDEN=1` เขียน golden ใหม่ ใช้กับ NestJS เท่านั้น ถ้าเก็บจาก Go จะไม่เหลืออะไรให้เทียบ
