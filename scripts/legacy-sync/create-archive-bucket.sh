#!/usr/bin/env bash
#
# สร้าง bucket สำหรับ TempLogs archive บน RustFS พร้อม user ที่เข้าถึงได้เฉพาะ bucket นี้
#
#   ./scripts/legacy-sync/create-archive-bucket.sh
#
# สคริปต์จะถามค่าที่ยังไม่ได้ตั้ง (รหัสผ่านไม่แสดงบนหน้าจอ) หรือกำหนดล่วงหน้าเป็น env ได้:
#   RUSTFS_ENDPOINT            เช่น http://siamatic.co.th:9000
#   RUSTFS_ADMIN_ACCESS_KEY    admin ที่สร้าง bucket/user ได้ (ใช้ชั่วคราว ไม่ถูกเก็บ)
#   RUSTFS_ADMIN_SECRET_KEY
#   ARCHIVE_BUCKET             ค่าเริ่ม smtrack-legacy-archive
#   ARCHIVE_APP_ACCESS_KEY     user ใหม่ของ bucket นี้
#   ARCHIVE_APP_SECRET_KEY     เว้นว่าง = สุ่มให้
#   ARCHIVE_CREDENTIALS_FILE   ไฟล์ที่เก็บค่าของ user ใหม่ (ค่าเริ่ม ~/smtrack-legacy-archive.env)
#
# ทำอะไรบ้าง: สร้าง bucket → สร้าง policy จำกัดที่ bucket เดียว → สร้าง user → ผูก policy
# → ทดสอบด้วย user ใหม่ (เขียน/อ่าน/ลบได้ และสร้าง bucket อื่นไม่ได้)
# ไม่ลบหรือแก้สิ่งที่มีอยู่: ถ้า user ชื่อนั้นมีอยู่แล้วจะหยุด
#
# ต้องมี rc (RustFS CLI) ที่ใช้ไวยากรณ์ `rc alias set`, `rc admin user add`, `rc admin policy ...`

set -euo pipefail
umask 077

die() { printf 'error: %s\n' "$*" >&2; exit 1; }
step() { printf '\n==> %s\n' "$*"; }

command -v rc >/dev/null || die "rc not found in PATH"

ask() { # ask VAR "prompt" [default] [secret]
  local var=$1 prompt=$2 default=${3:-} secret=${4:-} value
  [ -n "${!var:-}" ] && return
  if [ ! -t 0 ]; then
    [ -n "$default" ] || die "$var is required (no terminal to ask on)"
    printf -v "$var" '%s' "$default"
    return
  fi
  if [ -n "$secret" ]; then
    read -rsp "$prompt: " value; echo
  else
    read -rp "$prompt${default:+ [$default]}: " value
  fi
  printf -v "$var" '%s' "${value:-$default}"
}

ask RUSTFS_ENDPOINT "RustFS endpoint (e.g. http://host:9000)"
ask RUSTFS_ADMIN_ACCESS_KEY "Admin access key"
ask RUSTFS_ADMIN_SECRET_KEY "Admin secret key" "" secret
ask ARCHIVE_BUCKET "Bucket name" "smtrack-legacy-archive"
ask ARCHIVE_APP_ACCESS_KEY "Access key of the new bucket user" "${ARCHIVE_BUCKET}-app"
ARCHIVE_APP_SECRET_KEY=${ARCHIVE_APP_SECRET_KEY:-}
if [ -z "$ARCHIVE_APP_SECRET_KEY" ] && [ -t 0 ]; then
  read -rsp "Secret key of the new bucket user (empty = generate): " ARCHIVE_APP_SECRET_KEY; echo
fi
if [ -z "$ARCHIVE_APP_SECRET_KEY" ]; then
  ARCHIVE_APP_SECRET_KEY=$(openssl rand -hex 24)
fi

CREDENTIALS_FILE=${ARCHIVE_CREDENTIALS_FILE:-$HOME/smtrack-legacy-archive.env}
BUCKET=$ARCHIVE_BUCKET
APP_KEY=$ARCHIVE_APP_ACCESS_KEY
POLICY="${BUCKET}-rw"

[[ $BUCKET =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]] || die "invalid bucket name: $BUCKET"
[[ $APP_KEY =~ ^[A-Za-z0-9._@-]{3,64}$ ]] || die "access key must be 3-64 characters of A-Z a-z 0-9 . _ @ -"
[ ${#ARCHIVE_APP_SECRET_KEY} -ge 8 ] || die "secret key must be at least 8 characters"
[ "$APP_KEY" != "$RUSTFS_ADMIN_ACCESS_KEY" ] || die "the bucket user must not be the admin user"
[ ! -e "$CREDENTIALS_FILE" ] || die "$CREDENTIALS_FILE already exists; move it or set ARCHIVE_CREDENTIALS_FILE"

# alias ชั่วคราว: rc เก็บ secret ไว้ใน config ของมัน จึงลบทิ้งตอนจบเสมอ
SUFFIX=$$
ADMIN=archive-admin-$SUFFIX
APP=archive-app-$SUFFIX
WORK=$(mktemp -d)
cleanup() {
  rc alias remove "$ADMIN" >/dev/null 2>&1 || true
  rc alias remove "$APP" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

step "Connecting as admin"
# หมายเหตุ: rc รับ key ทาง argument จึงเห็นได้ใน `ps` ของเครื่องนี้ชั่วขณะ
rc alias set "$ADMIN" "$RUSTFS_ENDPOINT" "$RUSTFS_ADMIN_ACCESS_KEY" "$RUSTFS_ADMIN_SECRET_KEY" >/dev/null
rc bucket list "$ADMIN/" >/dev/null || die "admin credentials or endpoint rejected"

if rc admin user info "$ADMIN" "$APP_KEY" >/dev/null 2>&1; then
  die "user '$APP_KEY' already exists; choose another access key (nothing was changed)"
fi

step "Creating bucket $BUCKET"
rc bucket create "$ADMIN/$BUCKET" --ignore-existing

step "Creating policy $POLICY (this bucket only)"
cat > "$WORK/policy.json" <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ListThisBucket",
      "Effect": "Allow",
      "Action": [
        "s3:ListBucket",
        "s3:GetBucketLocation",
        "s3:ListBucketMultipartUploads"
      ],
      "Resource": ["arn:aws:s3:::${BUCKET}"]
    },
    {
      "Sid": "ReadWriteObjectsInThisBucket",
      "Effect": "Allow",
      "Action": [
        "s3:GetObject",
        "s3:PutObject",
        "s3:DeleteObject",
        "s3:AbortMultipartUpload",
        "s3:ListMultipartUploadParts"
      ],
      "Resource": ["arn:aws:s3:::${BUCKET}/*"]
    }
  ]
}
EOF
rc admin policy create "$ADMIN" "$POLICY" "$WORK/policy.json"

step "Creating user $APP_KEY"
rc admin user add "$ADMIN" "$APP_KEY" "$ARCHIVE_APP_SECRET_KEY"
rc admin policy attach "$ADMIN" "$POLICY" --user "$APP_KEY"

step "Saving credentials to $CREDENTIALS_FILE (mode 600)"
cat > "$CREDENTIALS_FILE" <<EOF
# smtrack legacy archive — $(date '+%Y-%m-%d %H:%M')
ARCHIVE_S3_ENDPOINT=$RUSTFS_ENDPOINT
ARCHIVE_S3_BUCKET=$BUCKET
ARCHIVE_S3_ACCESS_KEY=$APP_KEY
ARCHIVE_S3_SECRET_KEY=$ARCHIVE_APP_SECRET_KEY
ARCHIVE_S3_FORCE_PATH_STYLE=true
ARCHIVE_S3_REGION=us-east-1
EOF

step "Testing as the new user"
rc alias set "$APP" "$RUSTFS_ENDPOINT" "$APP_KEY" "$ARCHIVE_APP_SECRET_KEY" >/dev/null
echo "archive access check $(date +%s)" > "$WORK/probe.txt"
rc put "$WORK/probe.txt" "$APP/$BUCKET/_access-check/probe.txt"
rc bucket list "$APP/$BUCKET/_access-check/" | grep -q probe.txt || die "uploaded object is not listed"
rc object remove "$APP/$BUCKET/_access-check/probe.txt"
echo "ok: write, list, delete inside $BUCKET"

if rc bucket create "$APP/${BUCKET}-must-be-denied" >/dev/null 2>&1; then
  rc bucket remove "$ADMIN/${BUCKET}-must-be-denied" >/dev/null 2>&1 || true
  die "the new user could create another bucket: the policy is too broad. Remove user '$APP_KEY' and policy '$POLICY'."
fi
echo "ok: cannot create other buckets"

cat <<EOF

Done.
  bucket    $BUCKET
  user      $APP_KEY
  policy    $POLICY
  secrets   $CREDENTIALS_FILE   (contains the secret key; move it to .env / the k8s Secret, then delete it)

Put the ARCHIVE_S3_* lines from that file into .env (and the Secret of the service that runs the archive).
EOF
