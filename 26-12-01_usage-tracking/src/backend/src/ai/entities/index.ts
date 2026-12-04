export * from './ai-model.entity.js';
export * from './ai-model-price.entity.js';
export * from './conversation.entity.js';
export * from './message.entity.js';
export * from './model-cooldown.entity.js';
export * from './monthly-usage.entity.js';
export * from './team-model.entity.js';
export * from './team-settings.entity.js';
export * from './usage-record.entity.js';

import { AiModel } from './ai-model.entity.js';
import { AiModelPrice } from './ai-model-price.entity.js';
import { AiConversation } from './conversation.entity.js';
import { AiMessage } from './message.entity.js';
import { AiModelCooldown } from './model-cooldown.entity.js';
import {
  AiTeamMonthlyUsage,
  AiUserMonthlyUsage,
} from './monthly-usage.entity.js';
import { AiTeamModel } from './team-model.entity.js';
import { AiTeamSettings } from './team-settings.entity.js';
import { AiUsageRecord } from './usage-record.entity.js';

export const AI_ENTITIES = [
  AiModel,
  AiModelPrice,
  AiConversation,
  AiMessage,
  AiModelCooldown,
  AiTeamMonthlyUsage,
  AiUserMonthlyUsage,
  AiTeamModel,
  AiTeamSettings,
  AiUsageRecord,
];
