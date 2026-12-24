-- Các bản đã công bố của lớp phường, để quay lại bản trước. Bản không có nội dung là lần trả về dữ liệu gốc.
CREATE TABLE "ProcedureWardVersion" (
    "code" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "content" JSONB,
    "reviewedHash" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "publisherId" TEXT NOT NULL,
    "restoredFrom" INTEGER,
    "note" TEXT,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProcedureWardVersion_pkey" PRIMARY KEY ("code","number")
);

-- Kết quả xử lý báo nội dung chưa đúng.
ALTER TABLE "ProcedureReport" ADD COLUMN "resolution" TEXT,
ADD COLUMN "handlerId" TEXT,
ADD COLUMN "handledAt" TIMESTAMP(3);
CREATE INDEX "ProcedureReport_status_createdAt_idx" ON "ProcedureReport"("status", "createdAt");
