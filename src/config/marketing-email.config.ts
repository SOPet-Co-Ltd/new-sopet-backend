import { registerAs } from '@nestjs/config';

export default registerAs('marketingEmail', () => ({
  automationScanCron: process.env.MARKETING_AUTOMATION_SCAN_CRON?.trim() || '*/5 * * * *',
  cronTimezone: process.env.MARKETING_EMAIL_CRON_TZ?.trim() || 'Asia/Bangkok',
  resendWebhookSecret: process.env.RESEND_WEBHOOK_SECRET?.trim() || '',
}));
