import {
  BadRequestException,
  Controller,
  HttpCode,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { Request } from 'express';
import { Public } from '../../common/decorators';
import { MarketingEmailWebhookService } from './marketing-email-webhook.service';

@Controller('webhooks')
export class MarketingEmailWebhookController {
  constructor(private readonly webhookService: MarketingEmailWebhookService) {}

  @Public()
  @Post('resend')
  @HttpCode(200)
  async handleResend(@Req() req: RawBodyRequest<Request>) {
    const rawBody = req.rawBody?.toString('utf8');
    if (!rawBody) {
      throw new BadRequestException('Missing raw request body');
    }
    try {
      const payload = this.webhookService.verifyAndParse(rawBody, req.headers);
      await this.webhookService.handleResendEvent(payload);
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      throw new UnauthorizedException('Invalid webhook signature');
    }
    return { received: true };
  }
}
