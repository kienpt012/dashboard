import { type ArgumentsHost, type CallHandler, Catch, type ExceptionFilter, type ExecutionContext, HttpException, Injectable, type NestInterceptor } from '@nestjs/common';
import type { Request, Response } from 'express';
import { getClientIp, type RateLimitService } from './rate-limit';

/**
 * Lượt mỗi phút cho một địa chỉ mạng. Máy ở quầy, một toà chung cư hoặc một trạm di động thường ra chung một địa chỉ nên
 * tính cho khoảng 100 người tra cứu cùng lúc: mỗi người một phút tìm 6 lần, mở vài thủ tục (khoảng 25 lượt đọc, kể cả
 * khai báo tờ khai) và lấy 3 tệp mẫu. Mỗi việc một ngân sách để tải mẫu không làm hết lượt tìm. Tìm trong kho văn bản
 * chạy trên một luồng riêng nên thấp hơn.
 */
export const PUBLIC_LIMITS = { search: 600, laws: 240, read: 2500, template: 300, file: 120, fileParts: 6000 } as const;

export function spend(rate: RateLimitService, req: Request | undefined, budget: keyof typeof PUBLIC_LIMITS) {
  rate.consume('public-' + budget, getClientIp(req), { limit: PUBLIC_LIMITS[budget], windowMs: 60_000,
    message: 'Đang có nhiều lượt tra cứu từ mạng này. Vui lòng thử lại sau ít giây.' });
}

/** Số giây trình duyệt được dùng lại bản đã tải; hết giờ thì hỏi lại bằng ETag. Bản sửa của phường hiện ra chậm nhất sau chừng đó. */
export const FRESH = 60;
export function cacheable(res: Response | undefined, seconds: number) {
  res?.setHeader('Cache-Control', seconds ? 'public, max-age=' + seconds : 'no-store');
}

/** Trả lời quá lượt có thêm Retry-After để trình duyệt và máy khác biết lúc nên gọi lại. */
@Catch(HttpException)
export class RetryAfterFilter implements ExceptionFilter<HttpException> {
  catch(error: HttpException, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>(), body = error.getResponse(), status = error.getStatus();
    const seconds = typeof body === 'object' && (body as { retryAfterSeconds?: number }).retryAfterSeconds;
    if (seconds) res.setHeader('Retry-After', seconds);
    res.setHeader('Cache-Control', 'no-store');
    res.status(status).json(typeof body === 'object' ? body : { statusCode: status, message: body });
  }
}

/** Trạng thái rà soát và dữ liệu của cán bộ không để lại trong bộ nhớ đệm. */
@Injectable()
export class NoStoreInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    context.switchToHttp().getResponse<Response>().setHeader('Cache-Control', 'no-store');
    return next.handle();
  }
}
