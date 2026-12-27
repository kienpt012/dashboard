-- Lượt gửi lại cùng một chỗ từ cùng một nơi không tính vào số lượt báo độc lập.
ALTER TABLE "ProcedureReport" ADD COLUMN "repeated" BOOLEAN NOT NULL DEFAULT false;
