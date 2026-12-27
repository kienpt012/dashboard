FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci
COPY apps/api apps/api
RUN npm run prisma:generate -w @ioc/api && npm run build -w @ioc/api

FROM node:22-alpine
WORKDIR /app
# OCR tiếng Việt và tiếng Anh cho pipeline trích xuất tài liệu.
# Tesseract được Node khởi chạy theo từng tác vụ, không cần service riêng.
RUN apk add --no-cache \
    tesseract-ocr \
    tesseract-ocr-data-eng \
    tesseract-ocr-data-vie
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/api/dist ./dist
COPY --from=build /app/apps/api/data ./data
COPY --from=build /app/apps/api/prisma ./prisma
# Dữ liệu mẫu và trình thiết lập dùng chung thư viện bộ chỉ tiêu trong src (chạy bằng tsx).
COPY --from=build /app/apps/api/src ./src
COPY --from=build /app/apps/api/tsconfig.json ./tsconfig.json
COPY --from=build /app/apps/api/package.json ./package.json
COPY apps/api/docker-entrypoint.sh ./docker-entrypoint.sh
RUN sed -i 's/\r$//' ./docker-entrypoint.sh && chmod +x ./docker-entrypoint.sh
EXPOSE 3000
CMD ["./docker-entrypoint.sh"]
