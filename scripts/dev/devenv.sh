#!/bin/bash
# Nạp biến môi trường để chạy API dev trên một CSDL thử riêng (nằm trong Postgres của cụm Docker IOC).
# Dùng trong Git Bash, đứng ở gốc repo hoặc một worktree:
#   . scripts/dev/devenv.sh <tên-csdl> [cổng-api=3100] [cổng-web=5173]
# Sau đó: node apps/api/dist/main.js (sau npm run build -w @ioc/api), hoặc chạy các scripts/qa-*.mjs.
# Cấu hình (JWT_SECRET, mật khẩu Postgres, mật khẩu tài khoản mẫu…) lấy từ .env của thư mục checkout chính;
# không in giá trị nào ra màn hình. Chỉ nhận tên CSDL thử để không bao giờ trỏ nhầm vào dữ liệu đang chạy.

_ioc_db="$1"
case "$_ioc_db" in
  ioc_wp_*|ioc_qa_*|ioc_dev_*|ioc_laithieu_dev) ;;
  *) echo "devenv: tên CSDL thử phải có dạng ioc_wp_*, ioc_qa_*, ioc_dev_* (hoặc ioc_laithieu_dev)" >&2; return 1 2>/dev/null || exit 1 ;;
esac

_ioc_common="$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)"
IOC_MAIN_DIR="${IOC_MAIN_DIR:-${_ioc_common%/.git}}"
_ioc_env="${IOC_ENV_FILE:-$IOC_MAIN_DIR/.env}"
if [ ! -f "$_ioc_env" ]; then
  echo "devenv: không thấy $_ioc_env — chạy start-ioc.cmd một lần ở thư mục checkout chính, hoặc đặt IOC_ENV_FILE" >&2
  return 1 2>/dev/null || exit 1
fi

set -a; . "$_ioc_env"; set +a
_ioc_pw="$(node -e "process.stdout.write(encodeURIComponent(process.env.POSTGRES_PASSWORD || ''))")"
export IOC_MAIN_DIR
export DATABASE_URL="postgresql://${POSTGRES_USER:-ioc_admin}:${_ioc_pw}@127.0.0.1:${POSTGRES_PORT:-5432}/${_ioc_db}?schema=public"
export DIRECT_URL="$DATABASE_URL"
export PORT="${2:-3100}" NODE_ENV=development
export CORS_ORIGINS="http://localhost:${3:-5173},http://127.0.0.1:${3:-5173}"
export PUBLIC_APP_URL="http://localhost:${3:-5173}"
export VITE_API_URL="http://localhost:${PORT}/api"
export QA_API_URL="$VITE_API_URL" QA_ADMIN_PASSWORD="$DEMO_ADMIN_PASSWORD" QA_USER_PASSWORD="$DEMO_USER_PASSWORD"
# Worker đọc văn bản tắt mặc định để API dev không tranh việc với cụm Docker; bật lại bằng
#   unset DISABLE_EXTRACTION_WORKER
export DISABLE_EXTRACTION_WORKER=true
unset RUN_DEMO_SEED WEB_PORT API_PORT _ioc_pw _ioc_common
