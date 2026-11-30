import {
  PAYMENT_FAILED_EVENT,
  PAYMENT_SUCCEEDED_EVENT,
} from '../../../events/envelope.ts';
import type { PaymentEnvironment } from '../../payments/entities/payment.entity.ts';

export const WEBHOOK_TEST_EVENT = 'webhook.test';

export type WebhookEventType =
  | typeof PAYMENT_SUCCEEDED_EVENT
  | typeof PAYMENT_FAILED_EVENT
  | typeof WEBHOOK_TEST_EVENT;

export interface WebhookEnvelope {
  event_id: string;
  event_type: WebhookEventType;
  version: '1';
  occurred_at: string;
  environment: PaymentEnvironment;
  data: Record<string, unknown>;
}
