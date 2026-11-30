import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { APP_CONFIG } from '../../../config/config.module.ts';
import type { AppConfig } from '../../../config/configuration.ts';
import { WebhookDeliveryService } from './webhook-delivery.service.ts';

const DISPATCH_BATCH_SIZE = 20;

@Injectable()
export class WebhookDeliveryDispatcher
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(WebhookDeliveryDispatcher.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    private readonly deliveries: WebhookDeliveryService,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(
      () => void this.tick(),
      this.cfg.webhooks.dispatchSeconds * 1000,
    );
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;

    try {
      const batch = await this.deliveries.claimBatch(DISPATCH_BATCH_SIZE);
      await Promise.allSettled(
        batch.map(async (delivery) => {
          try {
            await this.deliveries.send(delivery.id);
          } catch (error) {
            this.logger.warn(
              `webhook delivery ${delivery.id} failed: ${this.message(error)}`,
            );
          }
        }),
      );
    } catch (error) {
      this.logger.warn(`webhook dispatch tick failed: ${this.message(error)}`);
    } finally {
      this.running = false;
    }
  }

  private message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
