#!/usr/bin/env bash
# รัน contract test กับ server ที่กำหนดใน SERVER_CMD (ค่าเริ่มต้นคือ NestJS ที่ build แล้ว)
#
#   test/blackbox/run.sh                                        # NestJS เทียบกับ golden
#   SERVER_CMD="$PWD/go/bin/server" test/blackbox/run.sh        # Go เทียบกับ golden เดียวกัน
#   UPDATE_GOLDEN=1 test/blackbox/run.sh                        # เก็บ golden ใหม่ (ใช้กับ NestJS เท่านั้น)
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root"

docker compose -f test/blackbox/docker-compose.yml up -d --wait
# shellcheck disable=SC1091
source test/blackbox/env.sh
npx prisma migrate deploy >/dev/null

work="$(mktemp -d)"
server_cmd="${SERVER_CMD:-node $root/dist/main}"
# รันจากโฟลเดอร์ว่าง ไม่ให้ server อ่าน .env ของ repo
(cd "$work" && exec $server_cmd) >"$work/server.log" 2>&1 &
pid=$!
trap 'kill $pid 2>/dev/null || true; wait $pid 2>/dev/null || true' EXIT

for _ in $(seq 1 100); do
  curl -fs "http://127.0.0.1:$PORT/legacy/health" >/dev/null && break
  kill -0 $pid 2>/dev/null || { cat "$work/server.log"; exit 1; }
  sleep 0.2
done

flags=(--ci)
[[ "${UPDATE_GOLDEN:-}" == 1 ]] && flags=(--ci=false -u)
status=0
npx jest --config test/blackbox/jest.config.json --runInBand "${flags[@]}" "$@" || status=$?
echo "server log: $work/server.log"
exit $status
