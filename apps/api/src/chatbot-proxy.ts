import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ArrayMaxSize, IsArray, IsIn, IsObject, IsOptional, IsString, MaxLength, MinLength, ValidateNested,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import type { Request } from 'express';
import { JwtAuthGuard, Roles, RolesGuard } from './common';
import { getClientIp, RateLimitService } from './rate-limit';

const Trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );

// Trạng thái do dịch vụ AI tạo, trình duyệt giữ và gửi lại ở lượt sau. Dịch vụ AI tra lại mã trước khi dùng.
class ChatStateDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  procedure?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  options?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  pending_aspects?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  last_aspects?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  answered_aspects?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(200)
  thieu_du_lieu?: string | null;
}

class HistoryItemDto {
  @IsIn(['user', 'assistant'])
  role!: 'user' | 'assistant';

  @IsString()
  @MaxLength(4000)
  content!: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ChatStateDto)
  state?: ChatStateDto | null;
}

export class ChatMessageDto {
  @Trim()
  @IsString({ message: 'Nội dung câu hỏi không hợp lệ' })
  @MinLength(1, { message: 'Câu hỏi không được để trống' })
  @MaxLength(2000, { message: 'Câu hỏi không được vượt quá 2000 ký tự' })
  message!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20, { message: 'Lịch sử trò chuyện không được vượt quá 20 tin nhắn' })
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => HistoryItemDto)
  history?: HistoryItemDto[];
}

class ClassifyDto {
  @Trim()
  @IsString({ message: 'Nội dung phản ánh không hợp lệ' })
  @MinLength(1, { message: 'Nội dung không được để trống' })
  @MaxLength(5000, { message: 'Nội dung không được vượt quá 5000 ký tự' })
  content!: string;
}

@Controller()
export class ChatbotProxyController {
  private readonly baseUrl: string;

  constructor(config: ConfigService, private readonly rateLimit: RateLimitService) {
    this.baseUrl = (config.get<string>('CHATBOT_API_URL') || 'http://127.0.0.1:8001').replace(/\/+$/, '');
  }

  @Get('public/tthc-chat/health')
  async health() {
    try {
      const response = await fetch(`${this.baseUrl}/health`, { signal: AbortSignal.timeout(3_000) });
      return { ready: response.ok && (await response.json())?.ready === true };
    } catch {
      return { ready: false };
    }
  }

  @Post(['public/tthc-chat', 'chatbot/chat'])
  async chat(@Body() dto: ChatMessageDto, @Req() request: Request) {
    const ip = getClientIp(request);
    this.rateLimit.consume('tthc-chat-minute', ip, {
      limit: 10, windowMs: 60_000,
      message: 'Bạn đã gửi 10 câu hỏi trong một phút. Vui lòng thử lại sau.',
    });
    this.rateLimit.consume('tthc-chat-hour', ip, {
      limit: 60, windowMs: 3_600_000,
      message: 'Bạn đã gửi 60 câu hỏi trong một giờ. Vui lòng thử lại sau.',
    });
    const result = await this.forward('/chat', {
      message: dto.message,
      history: dto.history ?? [],
    });
    if (typeof result?.answer !== 'string' || !result.answer.trim()) {
      throw new ServiceUnavailableException('Chưa nhận được câu trả lời. Vui lòng thử lại sau.');
    }
    return {
      answer: result.answer,
      suggestions: Array.isArray(result.suggestions)
        ? result.suggestions.filter((item: unknown) => typeof item === 'string')
        : [],
      state: result.state && typeof result.state === 'object' ? result.state : null,
    };
  }

  @Post('chatbot/classify')
  @UseGuards(JwtAuthGuard)
  async classify(@Body() dto: ClassifyDto): Promise<unknown> {
    return this.forward('/classify', { content: dto.content });
  }

  @Get('tthc-data')
  @UseGuards(JwtAuthGuard)
  async catalog(@Query('optional') optional?: string) {
    try {
      return await this.requestCatalog('/catalog', 'GET');
    } catch (error) {
      if (optional === '1' && error instanceof ServiceUnavailableException) return { unavailable: true };
      throw error;
    }
  }

  @Post('tthc-data/update')
  @HttpCode(202)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN', 'LEADER', 'CLERK')
  updateCatalog() {
    return this.requestCatalog('/catalog/update', 'POST');
  }

  private async requestCatalog(path: string, method: 'GET' | 'POST') {
    try {
      const response = await fetch(this.baseUrl + path, { method, signal: AbortSignal.timeout(10_000) });
      if (response.ok) return await response.json();
    } catch {
      // Chuyển lỗi kết nối hoặc phản hồi không hợp lệ thành thông báo chung.
    }
    throw new ServiceUnavailableException('Không kết nối được kho dữ liệu thủ tục.');
  }

  private async forward(path: string, body: unknown) {
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      });
      if (response.ok) return await response.json();
      if (response.status === 400 || response.status === 422) {
        throw new BadRequestException('Vui lòng kiểm tra lại nội dung đã gửi.');
      }
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new ServiceUnavailableException('Thời gian chờ đã hết. Vui lòng thử lại sau.');
      }
    }
    throw new ServiceUnavailableException('Dịch vụ tạm thời gián đoạn. Vui lòng thử lại sau.');
  }
}
