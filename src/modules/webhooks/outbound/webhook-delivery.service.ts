import {
  BadRequestException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHmac, randomUUID } from 'crypto';
import {
  LessThanOrEqual,
  Repository,
  type EntityManager,
  type FindOptionsWhere,
} from 'typeorm';
import { APP_CONFIG } from '../../../config/config.module.ts';
import type { AppConfig } from '../../../config/configuration.ts';
import { ApiError } from '../../../common/errors/api-error.ts';
import { isUuid } from '../../../common/utils/is-uuid.ts';
import { decryptPayload } from '../../providers/credentials/crypto.ts';
import type { PaymentEnvironment } from '../../payments/entities/payment.entity.ts';
import { ApplicationsService } from '../../applications/applications.service.ts';
import type { ActorContext } from '../../auth/jwt.guard.ts';
import {
  WebhookDelivery,
  WEBHOOK_DELIVERY_STATUS,
} from './entities/webhook-delivery.entity.ts';
import {
  WebhookEndpoint,
  WEBHOOK_ENDPOINT_STATUS,
} from './entities/webhook-endpoint.entity.ts';
import {
  WEBHOOK_TEST_EVENT,
  type WebhookEnvelope,
  type WebhookEventType,
} from './webhook-events.ts';
import {
  toWebhookDeliveryModel,
  type WebhookDeliveryModel,
} from './mappers/webhook-delivery.mapper.ts';

const RETRY_DELAYS_SECONDS = [30, 120, 600, 1800, 3600, 10800, 21600, 43200];
const RESPONSE_EXCERPT_LIMIT = 500;
const CLAIM_LEASE_MS = 60_000;

export type WebhookPayment = {
  id: string;
  organizationId: string;
  applicationId: string;
  environment: PaymentEnvironment;
  reference: string;
  amountMinor: string;
  capturedMinor: string;
  currency: string;
  status: string;
  method: string | null;
};

@Injectable()
export class WebhookDeliveryService {
  private readonly logger = new Logger(WebhookDeliveryService.name);

  constructor(
    @InjectRepository(WebhookDelivery)
    private readonly deliveries: Repository<WebhookDelivery>,
    @InjectRepository(WebhookEndpoint)
    private readonly endpoints: Repository<WebhookEndpoint>,
    private readonly applications: ApplicationsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async enqueue(
    tx: EntityManager,
    payment: WebhookPayment,
    eventType: WebhookEventType,
    reasonCode?: string,
  ): Promise<void> {
    const endpoint = await tx.findOne(WebhookEndpoint, {
      where: {
        applicationId: payment.applicationId,
        environment: payment.environment,
        status: WEBHOOK_ENDPOINT_STATUS.ACTIVE,
      },
    });
    if (!endpoint) return;

    const envelope = this.paymentEnvelope(payment, eventType, reasonCode);
    await tx.query(
      `INSERT INTO "webhook_deliveries"
          ("endpoint_id", "organization_id", "application_id",
           "payment_id", "event_id", "event_type", "payload", "status",
           "attempts", "next_attempt_at")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, now())
       ON CONFLICT (endpoint_id, event_type, payment_id) WHERE payment_id IS NOT NULL DO NOTHING`,
      [
        endpoint.id,
        payment.organizationId,
        payment.applicationId,
        payment.id,
        envelope.event_id,
        envelope.event_type,
        JSON.stringify(envelope),
        WEBHOOK_DELIVERY_STATUS.PENDING,
      ],
    );
  }

  async createTest(endpoint: WebhookEndpoint): Promise<WebhookDelivery> {
    const envelope: WebhookEnvelope = {
      event_id: randomUUID(),
      event_type: WEBHOOK_TEST_EVENT,
      version: '1',
      occurred_at: new Date().toISOString(),
      environment: endpoint.environment,
      data: { message: 'This is a test event from Wassimo.' },
    };

    return this.deliveries.save(
      this.deliveries.create({
        endpointId: endpoint.id,
        organizationId: endpoint.organizationId,
        applicationId: endpoint.applicationId,
        paymentId: null,
        eventId: envelope.event_id,
        eventType: envelope.event_type,
        payload: JSON.stringify(envelope),
        status: WEBHOOK_DELIVERY_STATUS.PENDING,
        attempts: 0,
        nextAttemptAt: new Date(Date.now() + CLAIM_LEASE_MS),
      }),
    );
  }

  async send(deliveryId: string): Promise<WebhookDelivery> {
    const delivery = await this.deliveries.findOneBy({ id: deliveryId });
    if (!delivery) {
      throw new NotFoundException(`Webhook delivery not found ${deliveryId}`);
    }

    const endpoint = await this.endpoints.findOneBy({ id: delivery.endpointId });
    if (!endpoint) return this.markDead(delivery, 'endpoint no longer exists');
    if (endpoint.status === WEBHOOK_ENDPOINT_STATUS.DISABLED) {
      return this.markDead(delivery, 'endpoint is disabled');
    }
    if (
      endpoint.status === WEBHOOK_ENDPOINT_STATUS.PENDING_VERIFICATION &&
      delivery.eventType !== WEBHOOK_TEST_EVENT
    ) {
      return this.markDead(delivery, 'endpoint is not verified');
    }

    let secret: string;
    try {
      secret = decryptPayload(endpoint.secretEncrypted, this.requireKey());
    } catch (error) {
      return this.recordFailure(
        delivery,
        null,
        null,
        `secret could not be decrypted: ${this.message(error)}`,
        true,
      );
    }

    const body = delivery.payload;
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', secret)
      .update(`${timestamp}.${body}`)
      .digest('hex');

    let responseStatus: number | null = null;
    let responseExcerpt: string | null = null;

    try {
      const response = await fetch(endpoint.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': 'wassimo-payment/1',
          'x-wassimo-event-id': delivery.eventId,
          'x-wassimo-event-type': delivery.eventType,
          'x-wassimo-timestamp': String(timestamp),
          'x-wassimo-signature': `v1=${signature}`,
        },
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(this.config.webhooks.timeoutMs),
      });

      responseStatus = response.status;
      responseExcerpt = (await response.text()).slice(0, RESPONSE_EXCERPT_LIMIT);

      if (response.status >= 200 && response.status < 300) {
        await this.deliveries.update(delivery.id, {
          status: WEBHOOK_DELIVERY_STATUS.DELIVERED,
          responseStatus,
          responseExcerpt,
          lastError: null,
          deliveredAt: new Date(),
        });

        if (
          delivery.eventType === WEBHOOK_TEST_EVENT &&
          endpoint.status === WEBHOOK_ENDPOINT_STATUS.PENDING_VERIFICATION
        ) {
          await this.endpoints.update(endpoint.id, {
            status: WEBHOOK_ENDPOINT_STATUS.ACTIVE,
            verifiedAt: new Date(),
            lastError: null,
          });
        }

        return this.deliveries.findOneByOrFail({ id: delivery.id });
      }

      const retryable =
        response.status === 408 ||
        response.status === 429 ||
        response.status >= 500;

      if (response.status === 410) {
        await this.endpoints.update(endpoint.id, {
          status: WEBHOOK_ENDPOINT_STATUS.DISABLED,
          lastError: 'endpoint returned 410 Gone',
        });
      }

      return this.recordFailure(
        delivery,
        responseStatus,
        responseExcerpt,
        `endpoint returned ${response.status}`,
        !retryable,
      );
    } catch (error) {
      const message =
        error instanceof Error && error.name === 'TimeoutError'
          ? 'request timed out'
          : this.message(error);
      return this.recordFailure(
        delivery,
        responseStatus,
        responseExcerpt,
        message,
        false,
      );
    }
  }

  async claimBatch(limit: number): Promise<WebhookDelivery[]> {
    return this.deliveries.manager.transaction(async (tx) => {
      const batch = await tx.find(WebhookDelivery, {
        where: {
          status: WEBHOOK_DELIVERY_STATUS.PENDING,
          nextAttemptAt: LessThanOrEqual(new Date()),
        },
        order: { createdAt: 'ASC' },
        take: limit,
        lock: { mode: 'pessimistic_write', onLocked: 'skip_locked' },
      });

      if (batch.length) {
        const lease = new Date(Date.now() + CLAIM_LEASE_MS);
        for (const row of batch) row.nextAttemptAt = lease;
        await tx.save(WebhookDelivery, batch);
      }

      return batch;
    });
  }

  async cancelPendingForEndpoint(
    endpointId: string,
    reason: string,
  ): Promise<void> {
    await this.deliveries.update(
      { endpointId, status: WEBHOOK_DELIVERY_STATUS.PENDING },
      { status: WEBHOOK_DELIVERY_STATUS.DEAD, lastError: reason },
    );
  }

  async listForApplication(
    actor: ActorContext,
    applicationId: string,
  ): Promise<WebhookDeliveryModel[]> {
    await this.applications.requireByIdForActor(actor, applicationId);
    const where: FindOptionsWhere<WebhookDelivery> = { applicationId };
    if (!actor.isSuperAdmin) {
      if (!actor.organizationId) return [];
      where.organizationId = actor.organizationId;
    }

    const rows = await this.deliveries.find({
      where,
      order: { createdAt: 'DESC' },
      take: 50,
    });
    return rows.map(toWebhookDeliveryModel);
  }

  async replay(
    actor: ActorContext,
    deliveryId: string,
  ): Promise<WebhookDeliveryModel> {
    if (!isUuid(deliveryId)) {
      throw new NotFoundException(`Webhook delivery not found ${deliveryId}`);
    }

    const where: FindOptionsWhere<WebhookDelivery> = { id: deliveryId };
    if (!actor.isSuperAdmin) {
      if (!actor.organizationId) {
        throw new NotFoundException(`Webhook delivery not found ${deliveryId}`);
      }
      where.organizationId = actor.organizationId;
    }

    const delivery = await this.deliveries.findOne({ where });
    if (!delivery) {
      throw new NotFoundException(`Webhook delivery not found ${deliveryId}`);
    }
    if (delivery.status !== WEBHOOK_DELIVERY_STATUS.DEAD) {
      throw new BadRequestException('only dead deliveries can be replayed');
    }

    await this.deliveries.update(delivery.id, {
      status: WEBHOOK_DELIVERY_STATUS.PENDING,
      attempts: 0,
      nextAttemptAt: new Date(),
      responseStatus: null,
      responseExcerpt: null,
      lastError: null,
      deliveredAt: null,
    });

    const sent = await this.send(delivery.id);
    return toWebhookDeliveryModel(sent);
  }

  private paymentEnvelope(
    payment: WebhookPayment,
    eventType: WebhookEventType,
    reasonCode?: string,
  ): WebhookEnvelope {
    return {
      event_id: randomUUID(),
      event_type: eventType,
      version: '1',
      occurred_at: new Date().toISOString(),
      environment: payment.environment,
      data: {
        payment_id: payment.id,
        reference: payment.reference,
        status: payment.status,
        amount_minor: Number(payment.amountMinor),
        captured_minor: Number(payment.capturedMinor),
        currency: payment.currency,
        method: payment.method,
        ...(reasonCode ? { reason_code: reasonCode } : {}),
      },
    };
  }

  private async markDead(
    delivery: WebhookDelivery,
    reason: string,
  ): Promise<WebhookDelivery> {
    await this.deliveries.update(delivery.id, {
      status: WEBHOOK_DELIVERY_STATUS.DEAD,
      lastError: reason,
    });
    return this.deliveries.findOneByOrFail({ id: delivery.id });
  }

  private async recordFailure(
    delivery: WebhookDelivery,
    responseStatus: number | null,
    responseExcerpt: string | null,
    error: string,
    permanent: boolean,
  ): Promise<WebhookDelivery> {
    const attempts = delivery.attempts + 1;
    const dead = permanent || attempts >= this.config.webhooks.maxAttempts;

    await this.deliveries.update(delivery.id, {
      status: dead
        ? WEBHOOK_DELIVERY_STATUS.DEAD
        : WEBHOOK_DELIVERY_STATUS.PENDING,
      attempts,
      responseStatus,
      responseExcerpt,
      lastError: error.slice(0, RESPONSE_EXCERPT_LIMIT),
      nextAttemptAt: new Date(Date.now() + this.retryDelayMs(attempts)),
    });

    if (dead) {
      this.logger.warn(
        `webhook delivery ${delivery.id} is dead after ${attempts} attempt(s): ${error}`,
      );
    }

    return this.deliveries.findOneByOrFail({ id: delivery.id });
  }

  private retryDelayMs(attempts: number): number {
    const seconds =
      RETRY_DELAYS_SECONDS[
        Math.min(attempts - 1, RETRY_DELAYS_SECONDS.length - 1)
      ];
    return seconds * 1000;
  }

  private requireKey(): string {
    const key = this.config.encryption.key;
    if (!key) {
      throw new ApiError(
        'encryption_key_missing',
        HttpStatus.INTERNAL_SERVER_ERROR,
        'ENCRYPTION_KEY is not configured; webhook secrets cannot be read',
      );
    }
    return key;
  }

  private message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
