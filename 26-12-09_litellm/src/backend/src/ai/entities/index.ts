export * from './conversation.entity.js';
export * from './message.entity.js';
export * from './tenant-key.entity.js';

import { AiConversation } from './conversation.entity.js';
import { AiMessage } from './message.entity.js';
import { AiTenantKey } from './tenant-key.entity.js';

export const AI_ENTITIES = [AiConversation, AiMessage, AiTenantKey];
