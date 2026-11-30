import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ActorContext, JwtGuard } from '../../auth/jwt.guard.ts';
import { PermissionGuard } from '../../auth/permission.guard.ts';
import { Permission } from '../../auth/permission.decorator.ts';
import {
  PAYMENT_ENVIRONMENTS,
  type PaymentEnvironment,
} from '../../payments/entities/payment.entity.ts';
import { CreateWebhookEndpointDto } from './dto/create-webhook-endpoint.dto.ts';
import { UpdateWebhookEndpointDto } from './dto/update-webhook-endpoint.dto.ts';
import { WebhookDeliveryService } from './webhook-delivery.service.ts';
import { WebhookEndpointService } from './webhook-endpoint.service.ts';

@Controller()
@UseGuards(JwtGuard, PermissionGuard)
export class OutboundWebhooksController {
  constructor(
    private readonly endpoints: WebhookEndpointService,
    private readonly deliveries: WebhookDeliveryService,
  ) {}

  @Get('applications/:id/webhook-endpoints')
  @Permission('webhooks:read')
  list(
    @Req() req: { actor: ActorContext },
    @Param('id') applicationId: string,
  ) {
    return this.endpoints.listForActor(req.actor, applicationId);
  }

  @Post('applications/:id/webhook-endpoints')
  @Permission('webhooks:manage')
  create(
    @Req() req: { actor: ActorContext },
    @Param('id') applicationId: string,
    @Body() dto: CreateWebhookEndpointDto,
  ) {
    return this.endpoints.createForActor(req.actor, applicationId, dto);
  }

  @Get('applications/:id/webhook-endpoints/:environment')
  @Permission('webhooks:read')
  get(
    @Req() req: { actor: ActorContext },
    @Param('id') applicationId: string,
    @Param('environment') environment: string,
  ) {
    return this.endpoints.getForActor(
      req.actor,
      applicationId,
      this.parseEnvironment(environment),
    );
  }

  @Patch('applications/:id/webhook-endpoints/:environment')
  @Permission('webhooks:manage')
  update(
    @Req() req: { actor: ActorContext },
    @Param('id') applicationId: string,
    @Param('environment') environment: string,
    @Body() dto: UpdateWebhookEndpointDto,
  ) {
    return this.endpoints.updateForActor(
      req.actor,
      applicationId,
      this.parseEnvironment(environment),
      dto,
    );
  }

  @Post('applications/:id/webhook-endpoints/:environment/rotate-secret')
  @Permission('webhooks:manage')
  rotateSecret(
    @Req() req: { actor: ActorContext },
    @Param('id') applicationId: string,
    @Param('environment') environment: string,
  ) {
    return this.endpoints.rotateSecretForActor(
      req.actor,
      applicationId,
      this.parseEnvironment(environment),
    );
  }

  @Delete('applications/:id/webhook-endpoints/:environment')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Permission('webhooks:manage')
  async remove(
    @Req() req: { actor: ActorContext },
    @Param('id') applicationId: string,
    @Param('environment') environment: string,
  ) {
    await this.endpoints.disableForActor(
      req.actor,
      applicationId,
      this.parseEnvironment(environment),
    );
  }

  @Get('applications/:id/webhook-deliveries')
  @Permission('webhooks:read')
  listDeliveries(
    @Req() req: { actor: ActorContext },
    @Param('id') applicationId: string,
  ) {
    return this.deliveries.listForApplication(req.actor, applicationId);
  }

  @Post('webhook-deliveries/:id/replay')
  @Permission('webhooks:manage')
  replay(
    @Req() req: { actor: ActorContext },
    @Param('id') deliveryId: string,
  ) {
    return this.deliveries.replay(req.actor, deliveryId);
  }

  private parseEnvironment(value: string): PaymentEnvironment {
    if (!PAYMENT_ENVIRONMENTS.includes(value as PaymentEnvironment)) {
      throw new BadRequestException('environment must be test or live');
    }
    return value as PaymentEnvironment;
  }
}
