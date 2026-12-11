export enum MarketingCampaignStatus {
  DRAFT = 'draft',
  SCHEDULED = 'scheduled',
  SENDING = 'sending',
  SENT = 'sent',
  CANCELLED = 'cancelled',
  FAILED = 'failed',
}

export enum MarketingCampaignAudience {
  ALL_SUBSCRIBERS = 'all_subscribers',
  SEGMENT = 'segment',
  MANUAL = 'manual',
}

export enum MarketingDeliverySource {
  CAMPAIGN = 'campaign',
  AUTOMATION = 'automation',
}

export enum MarketingDeliveryStatus {
  QUEUED = 'queued',
  SENT = 'sent',
  DELIVERED = 'delivered',
  OPENED = 'opened',
  CLICKED = 'clicked',
  BOUNCED = 'bounced',
  FAILED = 'failed',
  SKIPPED = 'skipped',
}

export enum MarketingAutomationKey {
  WELCOME = 'welcome',
  ABANDONED_CART = 'abandoned_cart',
}
