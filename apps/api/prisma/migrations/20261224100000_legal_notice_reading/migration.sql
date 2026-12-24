-- Loại, cơ quan ban hành để hiển thị; dấu của mục trên trang danh sách để biết khi nào cần đọc lại trang chi tiết.
ALTER TABLE "LegalNotice" ADD COLUMN "kind" TEXT NOT NULL DEFAULT '',
ADD COLUMN "issuer" TEXT NOT NULL DEFAULT '',
ADD COLUMN "mark" TEXT;

-- Vị trí đọc tiếp của lượt sau.
ALTER TABLE "ProcedureSyncRun" ADD COLUMN "cursor" JSONB;
