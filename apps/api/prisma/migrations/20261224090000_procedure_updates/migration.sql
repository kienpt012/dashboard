-- CreateEnum
CREATE TYPE "ProcedureSource" AS ENUM ('NATIONAL', 'GAZETTE', 'CITY', 'GOVERNMENT');

-- CreateEnum
CREATE TYPE "ProcedureLevel" AS ENUM ('LOCK', 'VERIFY', 'URGENT', 'NORMAL', 'AUTO');

-- CreateTable
CREATE TABLE "ProcedureRevision" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "ProcedureRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProcedureVersion" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "detail" JSONB NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "missingSince" TIMESTAMP(3),
    "missingCount" INTEGER NOT NULL DEFAULT 0,
    "withdrawn" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProcedureVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProcedureWard" (
    "code" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "reviewedHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "authorId" TEXT NOT NULL,
    "publisherId" TEXT,
    "published" JSONB,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProcedureWard_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "ProcedureFormState" (
    "formId" TEXT NOT NULL,
    "formVersion" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reason" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProcedureFormState_pkey" PRIMARY KEY ("formId","formVersion")
);

-- CreateTable
CREATE TABLE "ProcedureChange" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "fromHash" TEXT,
    "toHash" TEXT,
    "level" "ProcedureLevel" NOT NULL,
    "fields" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "dueAt" TIMESTAMP(3),
    "assigneeId" TEXT,
    "conclusion" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProcedureChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProcedureSyncRun" (
    "id" TEXT NOT NULL,
    "source" "ProcedureSource" NOT NULL,
    "trigger" "ConnectorRunTrigger" NOT NULL,
    "status" "ConnectorRunStatus" NOT NULL DEFAULT 'RUNNING',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "heartbeat" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "listed" INTEGER NOT NULL DEFAULT 0,
    "downloaded" INTEGER NOT NULL DEFAULT 0,
    "changed" INTEGER NOT NULL DEFAULT 0,
    "filled" INTEGER NOT NULL DEFAULT 0,
    "errors" INTEGER NOT NULL DEFAULT 0,
    "errorCode" TEXT,

    CONSTRAINT "ProcedureSyncRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LegalNotice" (
    "id" TEXT NOT NULL,
    "source" "ProcedureSource" NOT NULL,
    "sourceId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "issued" TEXT NOT NULL,
    "effective" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Chưa xác định',
    "url" TEXT NOT NULL,
    "files" TEXT[],
    "text" TEXT,
    "hash" TEXT NOT NULL,
    "relations" JSONB NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LegalNotice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LegalGap" (
    "kind" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "number" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'MISSING',
    "note" TEXT NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LegalGap_pkey" PRIMARY KEY ("kind","year","number")
);

-- CreateTable
CREATE TABLE "ProcedureDemand" (
    "day" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "ProcedureDemand_pkey" PRIMARY KEY ("day","kind","code")
);

-- CreateTable
CREATE TABLE "ProcedureReport" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProcedureReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProcedureVersion_code_active_idx" ON "ProcedureVersion"("code", "active");

-- CreateIndex
CREATE UNIQUE INDEX "ProcedureVersion_code_hash_key" ON "ProcedureVersion"("code", "hash");

-- CreateIndex
CREATE INDEX "ProcedureChange_status_level_dueAt_idx" ON "ProcedureChange"("status", "level", "dueAt");

-- CreateIndex
CREATE INDEX "ProcedureChange_code_createdAt_idx" ON "ProcedureChange"("code", "createdAt");

-- CreateIndex
CREATE INDEX "ProcedureSyncRun_source_startedAt_idx" ON "ProcedureSyncRun"("source", "startedAt");

-- CreateIndex
CREATE INDEX "LegalNotice_code_idx" ON "LegalNotice"("code");

-- CreateIndex
CREATE UNIQUE INDEX "LegalNotice_source_sourceId_key" ON "LegalNotice"("source", "sourceId");

-- CreateIndex
CREATE INDEX "LegalGap_year_status_idx" ON "LegalGap"("year", "status");

-- CreateIndex
CREATE INDEX "ProcedureReport_code_field_status_idx" ON "ProcedureReport"("code", "field", "status");

-- Chỉ một lượt đang chạy trên mỗi nguồn và một bản đang dùng trên mỗi mã.
CREATE UNIQUE INDEX "ProcedureSyncRun_running" ON "ProcedureSyncRun"("source") WHERE "status" = 'RUNNING';
CREATE UNIQUE INDEX "ProcedureVersion_current" ON "ProcedureVersion"("code") WHERE "active";
