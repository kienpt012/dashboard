// Mã lỗi của lượt lấy dữ liệu từ nguồn kết nối. Nhật ký kết nối lưu mã và thông báo ngắn bằng tiếng Việt; không bao giờ
// lưu phần thân phản hồi, token hay mật khẩu.

export type ConnectorErrorCode =
  | 'CONFIG'
  | 'HOST_NOT_ALLOWED'
  | 'NETWORK'
  | 'TIMEOUT'
  | 'TOO_LARGE'
  | 'TOKEN_FAILED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'SOURCE_ERROR'
  | 'REQUEST_REJECTED'
  | 'REDIRECT'
  | 'BAD_FORMAT'
  | 'MAPPING'
  | 'TOO_MANY_PAGES';

export class ConnectorError extends Error {
  constructor(
    readonly code: ConnectorErrorCode,
    message: string,
    readonly httpStatus?: number,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ConnectorError';
  }
}
