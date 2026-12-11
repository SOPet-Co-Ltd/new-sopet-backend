export interface MarketingSegmentFilterJson {
  registeredWithinDays?: number;
  hasPaidOrder?: boolean;
  neverOrdered?: boolean;
  customerIds?: string[];
}
