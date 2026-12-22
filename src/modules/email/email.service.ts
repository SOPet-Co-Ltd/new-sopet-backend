import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { Resend } from 'resend';

export interface SendEmailOptions {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  headers?: Record<string, string>;
  /**
   * When true and SES or Resend is configured, deliver even in development
   * (used for admin CMS explicit test sends).
   */
  forceSend?: boolean;
}

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly resendClient: Resend | null;
  private readonly sesClient: SESv2Client | null;
  private readonly sesConfigurationSetName: string | undefined;
  private readonly fromAddress: string;
  private readonly isDev: boolean;
  constructor(private readonly configService: ConfigService) {
    const apiKey = this.configService.get<string>('resend.apiKey');
    const from = this.configService.get<string>('resend.from') || 'noreply@sopet.org';
    const fromName = this.configService.get<string>('resend.fromName') || 'Sopet Marketplace';

    this.isDev =
      (this.configService.get<string>('app.environment') ??
        process.env.NODE_ENV ??
        'development') === 'development';
    this.fromAddress = `${fromName} <${from}>`;
    this.resendClient = apiKey ? new Resend(apiKey) : null;

    const sesEnabled = this.configService.get<boolean>('ses.enabled') !== false;
    const sesRegion = this.configService.get<string>('ses.region') || 'ap-southeast-7';
    this.sesConfigurationSetName =
      this.configService.get<string>('ses.configurationSetName') || undefined;
    const sesAccessKeyId = this.configService.get<string>('ses.accessKeyId');
    const sesSecretAccessKey = this.configService.get<string>('ses.secretAccessKey');

    if (sesEnabled) {
      this.sesClient = new SESv2Client({
        region: sesRegion,
        ...(sesAccessKeyId && sesSecretAccessKey
          ? {
              credentials: {
                accessKeyId: sesAccessKeyId,
                secretAccessKey: sesSecretAccessKey,
              },
            }
          : {}),
      });
    } else {
      this.sesClient = null;
    }

    if (!this.isDev && !this.resendClient && !this.sesClient) {
      this.logger.warn('No email transport configured — emails will be logged to console only');
    }
  }

  async send(options: SendEmailOptions): Promise<{ id: string | null }> {
    const recipients = Array.isArray(options.to) ? options.to : [options.to];
    const hasTransport = Boolean(this.sesClient || this.resendClient);
    const shouldDeliver = Boolean(options.forceSend && hasTransport) || !this.isDev;

    if (!shouldDeliver) {
      this.logDevEmail(recipients, options);
      return { id: null };
    }

    if (!hasTransport) {
      this.logger.log(`[dev] Email -> ${recipients.join(', ')} | ${options.subject}`);
      return { id: null };
    }

    if (this.sesClient) {
      try {
        const id = await this.sendViaSes(recipients, options);
        return { id };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(`SES send failed, attempting Resend fallback: ${message}`);
        if (!this.resendClient) {
          throw new Error(`Failed to send email: ${message}`);
        }
      }
    }

    return this.sendViaResend(recipients, options);
  }

  private async sendViaSes(
    recipients: string[],
    options: SendEmailOptions,
  ): Promise<string | null> {
    if (!this.sesClient) {
      throw new Error('SES client is not configured');
    }

    const response = await this.sesClient.send(
      new SendEmailCommand({
        FromEmailAddress: this.fromAddress,
        Destination: { ToAddresses: recipients },
        ReplyToAddresses: options.replyTo ? [options.replyTo] : undefined,
        ConfigurationSetName: this.sesConfigurationSetName,
        Content: {
          Simple: {
            Subject: { Data: options.subject, Charset: 'UTF-8' },
            Body: {
              Html: { Data: options.html, Charset: 'UTF-8' },
              ...(options.text ? { Text: { Data: options.text, Charset: 'UTF-8' } } : {}),
            },
            Headers: options.headers
              ? Object.entries(options.headers).map(([Name, Value]) => ({ Name, Value }))
              : undefined,
          },
        },
      }),
    );

    return response.MessageId ?? null;
  }

  private async sendViaResend(
    recipients: string[],
    options: SendEmailOptions,
  ): Promise<{ id: string | null }> {
    if (!this.resendClient) {
      throw new Error('Resend client is not configured');
    }

    const { data, error } = await this.resendClient.emails.send({
      from: this.fromAddress,
      to: recipients,
      subject: options.subject,
      html: options.html,
      text: options.text,
      replyTo: options.replyTo,
      headers: options.headers,
    });

    if (error) {
      this.logger.error(`Resend error: ${error.message}`, error.name);
      throw new Error(`Failed to send email: ${error.message}`);
    }

    return { id: data?.id ?? null };
  }

  private logDevEmail(recipients: string[], options: SendEmailOptions): void {
    const body = options.text ?? options.html;
    this.logger.log(
      '\n' +
        '========================================\n' +
        '[DEV EMAIL] not sent (development mode)\n' +
        `  To:      ${recipients.join(', ')}\n` +
        `  Subject: ${options.subject}\n` +
        `  Body:    ${body}\n` +
        '========================================',
    );
  }
}
