import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { Clock } from '../common/clock/index.js';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminController } from './admin/admin.controller.js';
import { AdminGuard } from './admin/admin.guard.js';
import { AiConfig } from './ai.config.js';
import { ModelCatalogService } from './catalog/model-catalog.service.js';
import { ChatController } from './chat/chat.controller.js';
import { ChatService } from './chat/chat.service.js';
import { ReplyRunnerService } from './chat/reply-runner.service.js';
import { AI_ENTITIES } from './entities/index.js';
import { ModelCooldownService } from './limits/model-cooldown.service.js';
import { RateLimitService } from './limits/rate-limit.service.js';
import { AnthropicProvider } from './providers/anthropic.provider.js';
import { CHAT_PROVIDERS } from './providers/chat-provider.js';
import { FakeProvider } from './providers/fake.provider.js';
import { OpenAiProvider } from './providers/openai.provider.js';
import { ProviderRegistry } from './providers/provider-registry.js';
import { SpendingService } from './usage/spending.service.js';
import { UsageProcessorService } from './usage/usage-processor.service.js';

@Module({
  imports: [TypeOrmModule.forFeature(AI_ENTITIES), ScheduleModule.forRoot()],
  controllers: [ChatController, AdminController],
  providers: [
    AiConfig,
    {
      provide: CHAT_PROVIDERS,
      inject: [AiConfig, Clock],
      useFactory: (config: AiConfig, clock: Clock) =>
        config.fakeProviders
          ? [new FakeProvider('openai'), new FakeProvider('anthropic')]
          : [
              new OpenAiProvider(config, clock),
              new AnthropicProvider(config, clock),
            ],
    },
    ProviderRegistry,
    ModelCatalogService,
    RateLimitService,
    ModelCooldownService,
    SpendingService,
    UsageProcessorService,
    ReplyRunnerService,
    ChatService,
    AdminGuard,
  ],
})
export class AiModule {}
