#!/bin/bash
# Tạo lại một CSDL thử từ đầu: xoá nếu đã có, áp migration, nạp bộ dữ liệu mẫu hiện hành.
#   bash scripts/dev/mkdb.sh <tên-csdl> [cổng-api=3100]     tạo (hoặc tạo lại) CSDL thử
#   bash scripts/dev/mkdb.sh --drop <tên-csdl>              xoá CSDL thử khi dùng xong
# Cần cụm Docker IOC đang chạy (container postgres). Tài khoản mẫu dùng mật khẩu DEMO_* trong .env.
set -e
drop=0
if [ "$1" = "--drop" ]; then drop=1; shift; fi
. "$(dirname "$0")/devenv.sh" "$1" "${2:-3100}"

psql_admin() {
  docker compose --project-directory "$IOC_MAIN_DIR" exec -T postgres \
    psql -U "${POSTGRES_USER:-ioc_admin}" -d postgres -v ON_ERROR_STOP=1 -q "$@"
}

psql_admin -c "DROP DATABASE IF EXISTS \"$1\" WITH (FORCE);"
if [ "$drop" = 1 ]; then echo "Đã xoá CSDL thử $1"; exit 0; fi
psql_admin -c "CREATE DATABASE \"$1\";"
npx prisma migrate deploy --schema apps/api/prisma/schema.prisma | tail -1
npm run db:seed 2>&1 | tail -1
echo "CSDL thử $1 sẵn sàng. API: . scripts/dev/devenv.sh $1 ${2:-3100} && node apps/api/dist/main.js"
