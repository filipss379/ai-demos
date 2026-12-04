import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { toErrorBody } from './http-error.filter.js';

describe('toErrorBody', () => {
  it('keeps a body that has its own code', () => {
    const error = new ForbiddenException({
      code: 'quota_exceeded',
      message: 'Quota used up.',
      limit: 10,
    });
    expect(toErrorBody(error.getResponse(), 403)).toEqual({
      code: 'quota_exceeded',
      message: 'Quota used up.',
      limit: 10,
    });
  });

  it('derives the code from the status for Nest exceptions', () => {
    const error = new NotFoundException('Note not found');
    expect(toErrorBody(error.getResponse(), 404)).toEqual({
      code: 'not_found',
      message: 'Note not found',
    });
  });

  it('lists validation messages', () => {
    const error = new BadRequestException([
      'title must be a string',
      'title should not be empty',
    ]);
    expect(toErrorBody(error.getResponse(), 400)).toEqual({
      code: 'validation_failed',
      message: 'title must be a string; title should not be empty',
      errors: ['title must be a string', 'title should not be empty'],
    });
  });
});
