import { registerAs } from '@nestjs/config';

export default registerAs('ses', () => ({
  /** When false, skip SES and use Resend only. Default true. */
  enabled: process.env.SES_ENABLED !== 'false',
  region: process.env.SES_REGION?.trim() || 'ap-southeast-7',
  configurationSetName: process.env.SES_CONFIGURATION_SET?.trim() || undefined,
  accessKeyId: process.env.SES_ACCESS_KEY_ID?.trim() || undefined,
  secretAccessKey: process.env.SES_SECRET_ACCESS_KEY?.trim() || undefined,
}));
