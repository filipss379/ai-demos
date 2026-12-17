import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * The LiteLLM service-account key of a tenant (its LiteLLM team), created by the backend on the tenant's first call
 * (master key, /key/service-account/generate). Every user of the tenant calls LiteLLM with it and is told apart by the
 * `user` field of the request. One key per tenant, not per user. The demo keeps it in plain text; in production encrypt
 * it or keep it in a secret store.
 */
@Entity('ai_tenant_keys')
export class AiTenantKey {
  @PrimaryColumn({ name: 'team_id', type: 'uuid' })
  teamId: string;

  /** The secret (sk-...) */
  @Column({ type: 'varchar', length: 200 })
  key: string;

  /** LiteLLM's id of the key (hash), as shown in its admin UI and spend logs */
  @Column({ name: 'key_id', type: 'varchar', length: 200 })
  keyId: string;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
