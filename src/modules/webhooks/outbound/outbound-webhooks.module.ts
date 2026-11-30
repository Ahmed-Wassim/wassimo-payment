import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ApplicationsModule } from '../../applications/applications.module.ts';
import { AuthModule } from '../../auth/auth.module.ts';
import { WebhookDelivery } from './entities/webhook-delivery.entity.ts';
import { WebhookEndpoint } from './entities/webhook-endpoint.entity.ts';
import { OutboundWebhooksController } from './outbound-webhooks.controller.ts';
import { WebhookDeliveryDispatcher } from './webhook-delivery.dispatcher.ts';
import { WebhookDeliveryService } from './webhook-delivery.service.ts';
import { WebhookEndpointService } from './webhook-endpoint.service.ts';

@Module({
  imports: [
    TypeOrmModule.forFeature([WebhookEndpoint, WebhookDelivery]),
    ApplicationsModule,
    AuthModule,
  ],
  controllers: [OutboundWebhooksController],
  providers: [
    WebhookEndpointService,
    WebhookDeliveryService,
    WebhookDeliveryDispatcher,
  ],
  exports: [WebhookDeliveryService],
})
export class OutboundWebhooksModule {}
