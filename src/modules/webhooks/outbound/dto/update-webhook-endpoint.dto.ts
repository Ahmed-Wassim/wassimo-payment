import { IsIn, IsOptional, IsUrl } from 'class-validator';

export const WEBHOOK_ENDPOINT_STATUS_ACTIONS = ['active', 'disabled'] as const;

export type WebhookEndpointStatusAction =
  (typeof WEBHOOK_ENDPOINT_STATUS_ACTIONS)[number];

export class UpdateWebhookEndpointDto {
  @IsOptional()
  @IsUrl({
    protocols: ['http', 'https'],
    require_protocol: true,
    require_tld: false,
    max_allowed_length: 2048,
  })
  url?: string;

  @IsOptional()
  @IsIn(WEBHOOK_ENDPOINT_STATUS_ACTIONS)
  status?: WebhookEndpointStatusAction;
}
