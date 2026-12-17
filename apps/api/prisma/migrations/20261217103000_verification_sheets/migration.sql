-- CreateEnum
CREATE TYPE "VerificationStage" AS ENUM ('SUBMITTED', 'DISPATCHED', 'RECEIVED', 'CHECKING', 'REVIEWED', 'CORRECTION', 'RETURNED', 'FINALIZED');

-- AlterTable
ALTER TABLE "SourceDocument" ADD COLUMN     "verificationRequired" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "IndicatorCandidate" ADD COLUMN     "verificationSheetId" TEXT;

-- CreateTable
CREATE TABLE "VerificationSheet" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "stage" "VerificationStage" NOT NULL DEFAULT 'SUBMITTED',
    "rows" JSONB NOT NULL,
    "workbook" BYTEA NOT NULL,
    "submittedById" TEXT NOT NULL,
    "assigneeId" TEXT,
    "scope" TEXT,
    "dueAt" TIMESTAMP(3),
    "review" JSONB,
    "history" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerificationSheet_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VerificationSheet_departmentId_stage_idx" ON "VerificationSheet"("departmentId", "stage");

-- CreateIndex
CREATE INDEX "VerificationSheet_assigneeId_stage_idx" ON "VerificationSheet"("assigneeId", "stage");

-- CreateIndex
CREATE UNIQUE INDEX "VerificationSheet_documentId_departmentId_revision_key" ON "VerificationSheet"("documentId", "departmentId", "revision");

-- CreateIndex
CREATE INDEX "IndicatorCandidate_verificationSheetId_idx" ON "IndicatorCandidate"("verificationSheetId");

-- AddForeignKey
ALTER TABLE "VerificationSheet" ADD CONSTRAINT "VerificationSheet_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "SourceDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerificationSheet" ADD CONSTRAINT "VerificationSheet_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IndicatorCandidate" ADD CONSTRAINT "IndicatorCandidate_verificationSheetId_fkey" FOREIGN KEY ("verificationSheetId") REFERENCES "VerificationSheet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
