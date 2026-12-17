import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiConfig } from './ai.config.js';
import { ChatController } from './chat/chat.controller.js';
import { ChatService } from './chat/chat.service.js';
import { ReplyRunnerService } from './chat/reply-runner.service.js';
import { AI_ENTITIES } from './entities/index.js';
import { LiteLlmAdminService } from './litellm/litellm-admin.service.js';
import { LiteLlmChatService } from './litellm/litellm-chat.service.js';
import { TenantKeysService } from './litellm/tenant-keys.service.js';

@Module({
  imports: [TypeOrmModule.forFeature(AI_ENTITIES)],
  controllers: [ChatController],
  providers: [
    AiConfig,
    LiteLlmAdminService,
    LiteLlmChatService,
    TenantKeysService,
    ReplyRunnerService,
    ChatService,
  ],
})
export class AiModule {}
