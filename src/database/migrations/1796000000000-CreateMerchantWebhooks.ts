import {
  Table,
  TableCheck,
  TableColumn,
  TableForeignKey,
  TableIndex,
  type MigrationInterface,
  type QueryRunner,
} from 'typeorm';

export class CreateMerchantWebhooks1796000000000
  implements MigrationInterface
{
  public async up(q: QueryRunner): Promise<void> {
    await q.addColumn(
      'payments',
      new TableColumn({
        name: 'environment',
        type: 'text',
        isNullable: true,
      }),
    );
    await q.query(
      `UPDATE "payments" p
          SET "environment" = pa."environment"
         FROM "provider_accounts" pa
        WHERE p."provider_account_id" = pa."id"`,
    );
    await q.query(
      `UPDATE "payments" SET "environment" = 'test' WHERE "environment" IS NULL`,
    );
    await q.query(
      `ALTER TABLE "payments" ALTER COLUMN "environment" SET NOT NULL`,
    );
    await q.query(
      `ALTER TABLE "payments"
         ADD CONSTRAINT "payments_environment_check"
         CHECK ("environment" IN ('test', 'live'))`,
    );

    await q.createTable(
      new Table({
        name: 'webhook_endpoints',
        columns: [
          {
            name: 'id',
            type: 'uuid',
            isPrimary: true,
            default: 'gen_random_uuid()',
          },
          { name: 'organization_id', type: 'uuid' },
          { name: 'application_id', type: 'uuid' },
          { name: 'environment', type: 'text' },
          { name: 'url', type: 'text' },
          { name: 'secret_encrypted', type: 'text' },
          {
            name: 'status',
            type: 'text',
            default: "'pending_verification'",
          },
          { name: 'verified_at', type: 'timestamptz', isNullable: true },
          { name: 'last_error', type: 'text', isNullable: true },
          { name: 'created_at', type: 'timestamptz', default: 'now()' },
          { name: 'updated_at', type: 'timestamptz', default: 'now()' },
        ],
        checks: [
          new TableCheck({
            name: 'webhook_endpoints_environment_check',
            expression: `"environment" IN ('test', 'live')`,
          }),
          new TableCheck({
            name: 'webhook_endpoints_status_check',
            expression: `"status" IN ('pending_verification', 'active', 'disabled')`,
          }),
        ],
      }),
    );
    await q.createForeignKeys('webhook_endpoints', [
      new TableForeignKey({
        name: 'FK_webhook_endpoints_organization_id',
        columnNames: ['organization_id'],
        referencedTableName: 'organizations',
        referencedColumnNames: ['id'],
        onDelete: 'CASCADE',
      }),
      new TableForeignKey({
        name: 'FK_webhook_endpoints_application_id',
        columnNames: ['application_id'],
        referencedTableName: 'applications',
        referencedColumnNames: ['id'],
        onDelete: 'CASCADE',
      }),
    ]);
    await q.createIndex(
      'webhook_endpoints',
      new TableIndex({
        name: 'webhook_endpoints_app_environment',
        columnNames: ['application_id', 'environment'],
        isUnique: true,
      }),
    );

    await q.createTable(
      new Table({
        name: 'webhook_deliveries',
        columns: [
          {
            name: 'id',
            type: 'uuid',
            isPrimary: true,
            default: 'gen_random_uuid()',
          },
          { name: 'endpoint_id', type: 'uuid' },
          { name: 'organization_id', type: 'uuid' },
          { name: 'application_id', type: 'uuid' },
          { name: 'payment_id', type: 'uuid', isNullable: true },
          { name: 'event_id', type: 'uuid' },
          { name: 'event_type', type: 'text' },
          { name: 'payload', type: 'text' },
          { name: 'status', type: 'text', default: "'pending'" },
          { name: 'attempts', type: 'int', default: 0 },
          { name: 'next_attempt_at', type: 'timestamptz', default: 'now()' },
          { name: 'response_status', type: 'int', isNullable: true },
          { name: 'response_excerpt', type: 'text', isNullable: true },
          { name: 'last_error', type: 'text', isNullable: true },
          { name: 'created_at', type: 'timestamptz', default: 'now()' },
          { name: 'delivered_at', type: 'timestamptz', isNullable: true },
        ],
        checks: [
          new TableCheck({
            name: 'webhook_deliveries_status_check',
            expression: `"status" IN ('pending', 'delivered', 'dead')`,
          }),
          new TableCheck({
            name: 'webhook_deliveries_attempts_check',
            expression: `"attempts" >= 0`,
          }),
        ],
      }),
    );
    await q.createForeignKeys('webhook_deliveries', [
      new TableForeignKey({
        name: 'FK_webhook_deliveries_endpoint_id',
        columnNames: ['endpoint_id'],
        referencedTableName: 'webhook_endpoints',
        referencedColumnNames: ['id'],
        onDelete: 'CASCADE',
      }),
    ]);
    await q.createIndex(
      'webhook_deliveries',
      new TableIndex({
        name: 'webhook_deliveries_pending',
        columnNames: ['status', 'next_attempt_at'],
      }),
    );
    await q.createIndex(
      'webhook_deliveries',
      new TableIndex({
        name: 'webhook_deliveries_application_created',
        columnNames: ['application_id', 'created_at'],
      }),
    );
    await q.query(
      `CREATE UNIQUE INDEX "webhook_deliveries_payment_event"
         ON "webhook_deliveries" ("endpoint_id", "event_type", "payment_id")
       WHERE "payment_id" IS NOT NULL`,
    );

    await q.query(
      `INSERT INTO "permissions" ("code", "name", "group_name") VALUES
         ('webhooks:read', 'View webhook endpoints and deliveries', 'webhooks'),
         ('webhooks:manage', 'Manage webhook endpoints', 'webhooks')
       ON CONFLICT ("code") DO NOTHING`,
    );
    await q.query(
      `INSERT INTO "role_permissions" ("role_id", "permission_code")
       SELECT r."id", p."code"
         FROM "roles" r
         JOIN "role_permissions" existing
           ON existing."role_id" = r."id"
          AND existing."permission_code" = 'apps:update'
         CROSS JOIN (VALUES ('webhooks:read'), ('webhooks:manage')) AS p("code")
       ON CONFLICT DO NOTHING`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `DELETE FROM "permissions" WHERE "code" IN ('webhooks:read', 'webhooks:manage')`,
    );
    await q.dropIndex('webhook_deliveries', 'webhook_deliveries_payment_event');
    await q.dropIndex('webhook_deliveries', 'webhook_deliveries_application_created');
    await q.dropIndex('webhook_deliveries', 'webhook_deliveries_pending');
    await q.dropTable('webhook_deliveries');
    await q.dropIndex('webhook_endpoints', 'webhook_endpoints_app_environment');
    await q.dropTable('webhook_endpoints');
    await q.query(
      `ALTER TABLE "payments" DROP CONSTRAINT "payments_environment_check"`,
    );
    await q.dropColumn('payments', 'environment');
  }
}
