# Công cụ cho người phát triển

Dùng trong Git Bash, đứng ở gốc repo hoặc một worktree. Cần cụm Docker IOC đang chạy (`start-ioc.cmd`) vì các
CSDL thử nằm trong chính container PostgreSQL của cụm, và `.env` ở thư mục checkout chính (start-ioc tạo sẵn).

| Công cụ | Việc |
|---|---|
| `mkdb.sh <csdl>` | Tạo lại một CSDL thử từ đầu: xoá nếu có, áp migration, nạp bộ dữ liệu mẫu. `mkdb.sh --drop <csdl>` để xoá. |
| `. devenv.sh <csdl> [cổng-api] [cổng-web]` | Nạp biến môi trường để chạy API dev và các `scripts/qa-*.mjs` trên CSDL thử đó. |
| `shot.mjs` | Chụp màn hình bằng Chrome không giao diện, đăng nhập sẵn bằng tài khoản mẫu; xem đầu tệp để biết tham số. |

Tên CSDL thử phải có dạng `ioc_wp_*`, `ioc_qa_*` hoặc `ioc_dev_*`; các công cụ từ chối mọi tên khác để không đụng vào
dữ liệu đang chạy (`ioc_laithieu`).

```bash
bash scripts/dev/mkdb.sh ioc_dev_thu
. scripts/dev/devenv.sh ioc_dev_thu 3100 5173
npm run build -w @ioc/api && node apps/api/dist/main.js &      # API dev ở cổng 3100
VITE_API_URL=$VITE_API_URL npm run dev -w @ioc/web &           # web dev ở cổng 5173
MSYS_NO_PATHCONV=1 node scripts/dev/shot.mjs --base http://localhost:5173 --api http://localhost:3100/api \
  --user chu.tich --route /admin --out shots/ban-lam-viec.png
node scripts/qa-schedule.mjs                                    # kịch bản QA đọc QA_API_URL từ devenv
bash scripts/dev/mkdb.sh --drop ioc_dev_thu
```

Chụp trên cụm Docker đang chạy (cổng 8080) thì chỉ cần `--user` và `--route`. Mật khẩu tài khoản mẫu lấy từ
`DEMO_ADMIN_PASSWORD`, `DEMO_USER_PASSWORD` trong `.env`; công cụ không in mật khẩu ra.
