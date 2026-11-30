import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { PaymentEnvironment } from '../../../payments/entities/payment.entity.ts';

export const WEBHOOK_ENDPOINT_STATUS = {
  PENDING_VERIFICATION: 'pending_verification',
  ACTIVE: 'active',
  DISABLED: 'disabled',
} as const;

export type WebhookEndpointStatus =
  (typeof WEBHOOK_ENDPOINT_STATUS)[keyof typeof WEBHOOK_ENDPOINT_STATUS];

@Entity('webhook_endpoints')
@Index('webhook_endpoints_app_environment', ['applicationId', 'environment'], {
  unique: true,
})
export class WebhookEndpoint {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'application_id', type: 'uuid' })
  applicationId!: string;

  @Column({ type: 'text' })
  environment!: PaymentEnvironment;

  @Column({ type: 'text' })
  url!: string;

  @Column({ name: 'secret_encrypted', type: 'text' })
  secretEncrypted!: string;

  @Column({ type: 'text', default: WEBHOOK_ENDPOINT_STATUS.PENDING_VERIFICATION })
  status!: WebhookEndpointStatus;

  @Column({ name: 'verified_at', type: 'timestamptz', nullable: true })
  verifiedAt!: Date | null;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
