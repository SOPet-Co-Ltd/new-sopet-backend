import { ConfigService } from '@nestjs/config';
import { EmailService } from './email.service';

const resendSend = jest.fn();
jest.mock('resend', () => ({
  Resend: jest.fn().mockImplementation(() => ({
    emails: { send: resendSend },
  })),
}));

const sesClientSend = jest.fn();
jest.mock('@aws-sdk/client-sesv2', () => ({
  SESv2Client: jest.fn().mockImplementation(() => ({
    send: sesClientSend,
  })),
  SendEmailCommand: jest.fn().mockImplementation((input: unknown) => ({ input })),
}));

function createConfig(values: Record<string, string | boolean | undefined>): ConfigService {
  const defaults: Record<string, string | boolean | undefined> = {
    'app.environment': 'production',
    'resend.apiKey': 're_test_key',
    'resend.from': 'noreply@sopet.org',
    'resend.fromName': 'Sopet Marketplace',
    'ses.enabled': true,
    'ses.region': 'ap-southeast-7',
    'ses.configurationSetName': undefined,
    'ses.accessKeyId': undefined,
    'ses.secretAccessKey': undefined,
  };
  const map = { ...defaults, ...values };
  return {
    get: (key: string) => map[key],
  } as unknown as ConfigService;
}

const baseOptions = {
  to: 'customer@example.com',
  subject: 'Test',
  html: '<p>Hi</p>',
  text: 'Hi',
};

describe('EmailService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    sesClientSend.mockResolvedValue({ MessageId: 'ses-msg-1' });
    resendSend.mockResolvedValue({ data: { id: 're_msg-1' }, error: null });
  });

  it('sends via SES and does not call Resend on success', async () => {
    const service = new EmailService(createConfig({}));

    const result = await service.send(baseOptions);

    expect(result).toEqual({ id: 'ses-msg-1' });
    expect(sesClientSend).toHaveBeenCalledTimes(1);
    expect(resendSend).not.toHaveBeenCalled();
  });

  it('falls back to Resend when SES fails', async () => {
    sesClientSend.mockRejectedValueOnce(new Error('SES sandbox rejection'));
    const service = new EmailService(createConfig({}));

    const result = await service.send(baseOptions);

    expect(result).toEqual({ id: 're_msg-1' });
    expect(sesClientSend).toHaveBeenCalledTimes(1);
    expect(resendSend).toHaveBeenCalledTimes(1);
  });

  it('throws when both SES and Resend fail', async () => {
    sesClientSend.mockRejectedValueOnce(new Error('SES down'));
    resendSend.mockResolvedValueOnce({
      data: null,
      error: { message: 'Resend down', name: 'api_error' },
    });
    const service = new EmailService(createConfig({}));

    await expect(service.send(baseOptions)).rejects.toThrow('Failed to send email');
  });

  it('uses Resend only when SES is disabled', async () => {
    const service = new EmailService(createConfig({ 'ses.enabled': false }));

    const result = await service.send(baseOptions);

    expect(result).toEqual({ id: 're_msg-1' });
    expect(sesClientSend).not.toHaveBeenCalled();
    expect(resendSend).toHaveBeenCalledTimes(1);
  });

  it('forceSend delivers via SES in development when SES is configured', async () => {
    const service = new EmailService(
      createConfig({
        'app.environment': 'development',
        'resend.apiKey': '',
      }),
    );

    const result = await service.send({ ...baseOptions, forceSend: true });

    expect(result).toEqual({ id: 'ses-msg-1' });
    expect(sesClientSend).toHaveBeenCalledTimes(1);
    expect(resendSend).not.toHaveBeenCalled();
  });

  it('logs and does not send in development without forceSend or transports', async () => {
    const service = new EmailService(
      createConfig({
        'app.environment': 'development',
        'resend.apiKey': '',
        'ses.enabled': false,
      }),
    );

    const result = await service.send(baseOptions);

    expect(result).toEqual({ id: null });
    expect(sesClientSend).not.toHaveBeenCalled();
    expect(resendSend).not.toHaveBeenCalled();
  });
});
