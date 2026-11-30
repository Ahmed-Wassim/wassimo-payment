import { IsIn, IsUrl } from 'class-validator';
import {
  PAYMENT_ENVIRONMENTS,
  type PaymentEnvironment,
} from '../../../payments/entities/payment.entity.ts';

export class CreateWebhookEndpointDto {
  @IsIn(PAYMENT_ENVIRONMENTS)
  environment!: PaymentEnvironment;

  @IsUrl({
    protocols: ['http', 'https'],
    require_protocol: true,
    require_tld: false,
    max_allowed_length: 2048,
  })
  url!: string;
}
