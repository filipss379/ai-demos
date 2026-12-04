import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity('greetings')
@Index('IDX_greetings_tenant_created', ['tenantId', 'createdAt'])
export class Greeting {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar', length: 500 })
  message: string;

  /**
   * Set from the injected Clock, not by the database (no @CreateDateColumn): one clock for the whole app. The column
   * default only covers rows inserted outside the app, such as seeds in migrations.
   */
  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;
}
