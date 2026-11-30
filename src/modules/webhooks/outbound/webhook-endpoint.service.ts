import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'crypto';
import { QueryFailedError, Repository } from 'typeorm';
import { APP_CONFIG } from '../../../config/config.module.ts';
import type { AppConfig } from '../../../config/configuration.ts';
import { ApiError } from '../../../common/errors/api-error.ts';
import { ApplicationsService } from '../../applications/applications.service.ts';
import { encryptPayload } from '../../providers/credentials/crypto.ts';
import type { PaymentEnvironment } from '../../payments/entities/payment.entity.ts';
import type { ActorContext } from '../../auth/jwt.guard.ts';
import {
  WebhookEndpoint,
  WEBHOOK_ENDPOINT_STATUS,
} from './entities/webhook-endpoint.entity.ts';
import { WEBHOOK_DELIVERY_STATUS } from './entities/webhook-delivery.entity.ts';
import { WebhookDeliveryService } from './webhook-delivery.service.ts';
import {
  toWebhookEndpointModel,
  type WebhookEndpointModel,
} from './mappers/webhook-endpoint.mapper.ts';
import type { CreateWebhookEndpointDto } from './dto/create-webhook-endpoint.dto.ts';
import type { UpdateWebhookEndpointDto } from './dto/update-webhook-endpoint.dto.ts';

const UNIQUE_VIOLATION = '23505';

export type WebhookEndpointWithSecret = {
  endpoint: WebhookEndpointModel;
  secret: string;
};

@Injectable()
export class WebhookEndpointService {
  constructor(
    @InjectRepository(WebhookEndpoint)
    private readonly endpoints: Repository<WebhookEndpoint>,
    private readonly applications: ApplicationsService,
    private readonly deliveries: WebhookDeliveryService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async createForActor(
    actor: ActorContext,
    applicationId: string,
    dto: CreateWebhookEndpointDto,
  ): Promise<WebhookEndpointWithSecret> {
    const app = await this.applications.requireByIdForActor(actor, applicationId);
    this.assertUrl(dto.url, dto.environment);

    const secret = this.generateSecret();

    try {
      const endpoint = await this.endpoints.save(
        this.endpoints.create({
          organizationId: app.organization.id,
          applicationId: app.id,
          environment: dto.environment,
          url: dto.url,
          secretEncrypted: this.encrypt(secret),
          status: WEBHOOK_ENDPOINT_STATUS.PENDING_VERIFICATION,
        }),
      );

      return {
        endpoint: toWebhookEndpointModel(await this.verify(endpoint)),
        secret,
      };
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        error.driverError.code === UNIQUE_VIOLATION
      ) {
        throw new ConflictException(
          `a webhook endpoint already exists for ${dto.environment}`,
        );
      }
      throw error;
    }
  }

  async listForActor(
    actor: ActorContext,
    applicationId: string,
  ): Promise<WebhookEndpointModel[]> {
    await this.applications.requireByIdForActor(actor, applicationId);

    const rows = await this.endpoints.find({
      where: { applicationId },
      order: { environment: 'ASC' },
    });
    return rows.map(toWebhookEndpointModel);
  }

  async getForActor(
    actor: ActorContext,
    applicationId: string,
    environment: PaymentEnvironment,
  ): Promise<WebhookEndpointModel> {
    return toWebhookEndpointModel(
      await this.requireEntity(actor, applicationId, environment),
    );
  }

  async updateForActor(
    actor: ActorContext,
    applicationId: string,
    environment: PaymentEnvironment,
    dto: UpdateWebhookEndpointDto,
  ): Promise<WebhookEndpointModel> {
    const endpoint = await this.requireEntity(actor, applicationId, environment);

    if (dto.url !== undefined && dto.url !== endpoint.url) {
      this.assertUrl(dto.url, environment);
      endpoint.url = dto.url;
      endpoint.status = WEBHOOK_ENDPOINT_STATUS.PENDING_VERIFICATION;
      endpoint.verifiedAt = null;
      endpoint.lastError = null;
      await this.endpoints.save(endpoint);
      await this.deliveries.cancelPendingForEndpoint(
        endpoint.id,
        'endpoint url changed',
      );
      return toWebhookEndpointModel(await this.verify(endpoint));
    }

    if (dto.status === 'disabled') {
      endpoint.status = WEBHOOK_ENDPOINT_STATUS.DISABLED;
      endpoint.lastError = null;
      await this.endpoints.save(endpoint);
      await this.deliveries.cancelPendingForEndpoint(
        endpoint.id,
        'endpoint disabled',
      );
      return toWebhookEndpointModel(endpoint);
    }

    if (dto.status === 'active' && endpoint.status !== WEBHOOK_ENDPOINT_STATUS.ACTIVE) {
      endpoint.status = WEBHOOK_ENDPOINT_STATUS.PENDING_VERIFICATION;
      endpoint.verifiedAt = null;
      endpoint.lastError = null;
      await this.endpoints.save(endpoint);
      return toWebhookEndpointModel(await this.verify(endpoint));
    }

    return toWebhookEndpointModel(endpoint);
  }

  async rotateSecretForActor(
    actor: ActorContext,
    applicationId: string,
    environment: PaymentEnvironment,
  ): Promise<WebhookEndpointWithSecret> {
    const endpoint = await this.requireEntity(actor, applicationId, environment);
    const secret = this.generateSecret();

    endpoint.secretEncrypted = this.encrypt(secret);
    await this.endpoints.save(endpoint);

    return { endpoint: toWebhookEndpointModel(endpoint), secret };
  }

  async disableForActor(
    actor: ActorContext,
    applicationId: string,
    environment: PaymentEnvironment,
  ): Promise<void> {
    const endpoint = await this.requireEntity(actor, applicationId, environment);

    endpoint.status = WEBHOOK_ENDPOINT_STATUS.DISABLED;
    endpoint.lastError = null;
    await this.endpoints.save(endpoint);
    await this.deliveries.cancelPendingForEndpoint(
      endpoint.id,
      'endpoint disabled',
    );
  }

  private async requireEntity(
    actor: ActorContext,
    applicationId: string,
    environment: PaymentEnvironment,
  ): Promise<WebhookEndpoint> {
    await this.applications.requireByIdForActor(actor, applicationId);

    const endpoint = await this.endpoints.findOneBy({
      applicationId,
      environment,
    });
    if (!endpoint) {
      throw new NotFoundException(
        `Webhook endpoint not found for ${environment}`,
      );
    }
    return endpoint;
  }

  private async verify(endpoint: WebhookEndpoint): Promise<WebhookEndpoint> {
    const delivery = await this.deliveries.createTest(endpoint);
    const sent = await this.deliveries.send(delivery.id);

    if (sent.status === WEBHOOK_DELIVERY_STATUS.DELIVERED) {
      endpoint.status = WEBHOOK_ENDPOINT_STATUS.ACTIVE;
      endpoint.verifiedAt = new Date();
      endpoint.lastError = null;
    } else {
      endpoint.status = WEBHOOK_ENDPOINT_STATUS.PENDING_VERIFICATION;
      endpoint.verifiedAt = null;
      endpoint.lastError = sent.lastError ?? 'test delivery failed';
    }

    return this.endpoints.save(endpoint);
  }

  private assertUrl(url: string, environment: PaymentEnvironment): void {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new BadRequestException('webhook url is not a valid URL');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new BadRequestException('webhook url must use http or https');
    }
    if (environment === 'live' && parsed.protocol !== 'https:') {
      throw new BadRequestException('live webhook urls must use https');
    }
    if (parsed.username || parsed.password) {
      throw new BadRequestException('webhook url must not contain credentials');
    }
    if (parsed.hash) {
      throw new BadRequestException('webhook url must not contain a fragment');
    }
  }

  private generateSecret(): string {
    return `whsec_${randomBytes(32).toString('base64url')}`;
  }

  private encrypt(secret: string): string {
    const key = this.config.encryption.key;
    if (!key) {
      throw new ApiError(
        'encryption_key_missing',
        HttpStatus.INTERNAL_SERVER_ERROR,
        'ENCRYPTION_KEY is not configured; webhook secrets cannot be stored',
      );
    }
    return encryptPayload(secret, key);
  }
}
