FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci
COPY apps/web apps/web
COPY apps/api/src/procedures-source.ts apps/api/src/procedures-source.ts
# Bộ kiểm tra cấu hình bàn làm việc dùng chung với máy chủ (apps/web/src/pages/workspace/model.ts nhập trực tiếp tệp này).
COPY apps/api/src/workspace-schema.ts apps/api/src/workspace-schema.ts
COPY apps/api/src/target-threshold.ts apps/api/src/target-threshold.ts
ARG VITE_API_URL=/api
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build -w @ioc/web

FROM nginx:1.27-alpine
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
