import type { PaymentEnvironment } from '../../../payments/entities/payment.entity.ts';
import {
  WebhookEndpoint,
  WebhookEndpointStatus,
} from '../entities/webhook-endpoint.entity.ts';

export class WebhookEndpointModel {
  id!: string;
  application_id!: string;
  environment!: PaymentEnvironment;
  url!: string;
  status!: WebhookEndpointStatus;
  verified_at!: Date | null;
  last_error!: string | null;
  created_at!: Date;
  updated_at!: Date;
}

export function toWebhookEndpointModel(
  row: WebhookEndpoint,
): WebhookEndpointModel {
  return {
    id: row.id,
    application_id: row.applicationId,
    environment: row.environment,
    url: row.url,
    status: row.status,
    verified_at: row.verifiedAt,
    last_error: row.lastError,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}
