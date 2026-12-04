import {
  Column,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  type Relation,
} from 'typeorm';
import { AiMessage } from './message.entity.js';

/** A conversation of one user in one team; only its author reads or continues it. */
@Entity('ai_conversations')
export class AiConversation {
  static readonly TITLE_MAX_LENGTH = 200;

  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'team_id', type: 'uuid' })
  teamId: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar', length: 200 })
  title: string;

  /** Set from the Clock (not by the database), like every time in the app; the default covers seeds. */
  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;

  @Column({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @OneToMany(() => AiMessage, (message) => message.conversation)
  messages?: Relation<AiMessage[]>;

  static titleFrom(message: string): string {
    const title = message.split(/\s+/).filter(Boolean).join(' ');
    return title.length <= this.TITLE_MAX_LENGTH
      ? title
      : `${title.slice(0, this.TITLE_MAX_LENGTH - 1)}…`;
  }
}
