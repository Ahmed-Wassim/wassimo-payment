import {
  WebhookDelivery,
  WebhookDeliveryStatus,
} from '../entities/webhook-delivery.entity.ts';

export class WebhookDeliveryModel {
  id!: string;
  endpoint_id!: string;
  payment_id!: string | null;
  event_id!: string;
  event_type!: string;
  status!: WebhookDeliveryStatus;
  attempts!: number;
  response_status!: number | null;
  response_excerpt!: string | null;
  last_error!: string | null;
  created_at!: Date;
  delivered_at!: Date | null;
  payload!: Record<string, unknown>;
}

export function toWebhookDeliveryModel(
  row: WebhookDelivery,
): WebhookDeliveryModel {
  return {
    id: row.id,
    endpoint_id: row.endpointId,
    payment_id: row.paymentId,
    event_id: row.eventId,
    event_type: row.eventType,
    status: row.status,
    attempts: row.attempts,
    response_status: row.responseStatus,
    response_excerpt: row.responseExcerpt,
    last_error: row.lastError,
    created_at: row.createdAt,
    delivered_at: row.deliveredAt,
    payload: JSON.parse(row.payload) as Record<string, unknown>,
  };
}
