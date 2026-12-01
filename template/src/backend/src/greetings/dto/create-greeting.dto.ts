import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class CreateGreetingDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  message: string;
}
