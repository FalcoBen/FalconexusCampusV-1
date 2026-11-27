import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ConflictException,
  HttpException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { prismaErrorCode } from './prisma-errors.js';

/**
 * Last-resort mapping for Prisma errors that no service-level handler caught.
 *
 * Signup and OAuth catch P2002 themselves because they can retry or return a
 * specific message; this filter makes sure a race in any other auth path is a
 * deterministic 409 instead of an opaque 500.
 */
@Catch()
export class PrismaExceptionFilter extends BaseExceptionFilter {
  private readonly logger = new Logger(PrismaExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    if (exception instanceof HttpException) {
      super.catch(exception, host);
      return;
    }

    switch (prismaErrorCode(exception)) {
      case 'P2002':
        this.logger.warn('Unhandled unique constraint violation mapped to 409');
        super.catch(
          new ConflictException('That value is already in use'),
          host,
        );
        return;
      case 'P2003':
        this.logger.warn('Unhandled foreign key violation mapped to 400');
        super.catch(
          new BadRequestException('Related record does not exist'),
          host,
        );
        return;
      case 'P2025':
        super.catch(new NotFoundException('Record not found'), host);
        return;
      default:
        super.catch(exception, host);
    }
  }
}
