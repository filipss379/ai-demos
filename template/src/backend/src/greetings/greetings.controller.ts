import { Body, Controller, Get, Post } from '@nestjs/common';
import {
  CurrentIdentity,
  type RequestIdentity,
} from '../common/identity/index.js';
import { CreateGreetingDto } from './dto/create-greeting.dto.js';
import { Greeting } from './greeting.entity.js';
import { GreetingsService } from './greetings.service.js';

@Controller('greetings')
export class GreetingsController {
  constructor(private readonly greetingsService: GreetingsService) {}

  @Get()
  findAll(@CurrentIdentity() identity: RequestIdentity): Promise<Greeting[]> {
    return this.greetingsService.findAll(identity);
  }

  @Post()
  create(
    @CurrentIdentity() identity: RequestIdentity,
    @Body() dto: CreateGreetingDto,
  ): Promise<Greeting> {
    return this.greetingsService.create(identity, dto.message);
  }
}
