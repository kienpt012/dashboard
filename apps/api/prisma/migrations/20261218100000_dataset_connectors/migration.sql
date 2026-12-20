-- Nguồn kết nối của bảng dữ liệu (LGSP, API trực tiếp, tệp) và nhật ký từng lượt lấy dữ liệu.
-- Cấu hình chỉ giữ tên biến môi trường của tài khoản kết nối (CONNECTOR_<MÃ>_*), không lưu mật khẩu hay token.
-- Dòng dữ liệu lấy từ nguồn ghi lại lượt lấy (sourceRunId) và khoá nguồn (sourceKey) để cập nhật theo khoá.

-- CreateEnum
CREATE TYPE "ConnectorKind" AS ENUM ('LGSP', 'API', 'FILE');

-- CreateEnum
CREATE TYPE "ConnectorRunTrigger" AS ENUM ('SCHEDULED', 'MANUAL', 'PREVIEW');

-- CreateEnum
CREATE TYPE "ConnectorRunStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED');

-- AlterTable
ALTER TABLE "DatasetRow" ADD COLUMN     "sourceKey" TEXT,
ADD COLUMN     "sourceRunId" TEXT;

-- CreateTable
CREATE TABLE "DatasetConnector" (
    "id" TEXT NOT NULL,
    "datasetId" TEXT NOT NULL,
    "kind" "ConnectorKind" NOT NULL,
    "endpoint" TEXT NOT NULL,
    "format" TEXT NOT NULL DEFAULT 'auto',
    "request" JSONB,
    "auth" JSONB,
    "credentialKey" TEXT,
    "mapping" JSONB NOT NULL,
    "scheduleEnabled" BOOLEAN NOT NULL DEFAULT false,
    "nextRunAt" TIMESTAMP(3),
    "leaseUntil" TIMESTAMP(3),
    "lastRunAt" TIMESTAMP(3),
    "lastStatus" "ConnectorRunStatus",
    "lastSuccessAt" TIMESTAMP(3),
    "failureCount" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DatasetConnector_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConnectorRun" (
    "id" TEXT NOT NULL,
    "connectorId" TEXT NOT NULL,
    "datasetId" TEXT NOT NULL,
    "trigger" "ConnectorRunTrigger" NOT NULL,
    "status" "ConnectorRunStatus" NOT NULL DEFAULT 'RUNNING',
    "source" TEXT NOT NULL,
    "actorId" TEXT,
    "actorName" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "receivedCount" INTEGER NOT NULL DEFAULT 0,
    "writtenCount" INTEGER NOT NULL DEFAULT 0,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "httpStatus" INTEGER,
    "detail" JSONB,

    CONSTRAINT "ConnectorRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DatasetConnector_datasetId_key" ON "DatasetConnector"("datasetId");

-- CreateIndex
CREATE INDEX "DatasetConnector_scheduleEnabled_nextRunAt_idx" ON "DatasetConnector"("scheduleEnabled", "nextRunAt");

-- CreateIndex
CREATE INDEX "ConnectorRun_connectorId_startedAt_idx" ON "ConnectorRun"("connectorId", "startedAt");

-- CreateIndex
CREATE INDEX "ConnectorRun_datasetId_startedAt_idx" ON "ConnectorRun"("datasetId", "startedAt");

-- CreateIndex
CREATE INDEX "ConnectorRun_startedAt_idx" ON "ConnectorRun"("startedAt");

-- CreateIndex
CREATE INDEX "DatasetRow_sourceRunId_idx" ON "DatasetRow"("sourceRunId");

-- CreateIndex
CREATE UNIQUE INDEX "DatasetRow_datasetId_sourceKey_key" ON "DatasetRow"("datasetId", "sourceKey");

-- AddForeignKey
ALTER TABLE "DatasetRow" ADD CONSTRAINT "DatasetRow_sourceRunId_fkey" FOREIGN KEY ("sourceRunId") REFERENCES "ConnectorRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DatasetConnector" ADD CONSTRAINT "DatasetConnector_datasetId_fkey" FOREIGN KEY ("datasetId") REFERENCES "Dataset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConnectorRun" ADD CONSTRAINT "ConnectorRun_connectorId_fkey" FOREIGN KEY ("connectorId") REFERENCES "DatasetConnector"("id") ON DELETE CASCADE ON UPDATE CASCADE;
