import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  ConflictError,
  EntityNotFoundError,
  InvalidDataError,
  SlotUnavailableError,
} from './errors';

/**
 * Maps domain errors to HTTP (EntityNotFound → 404, InvalidData → 400,
 * SlotUnavailable / Conflict → 409) and lets Nest's own HttpExceptions
 * through. Anything else is a 500 with a generic body: provider errors and
 * stack traces never reach the client (they are logged).
 */
@Catch()
export class DomainExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(DomainExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      // Always the same JSON shape, also for `new HttpException('text', …)`.
      response
        .status(status)
        .json(
          typeof body === 'string'
            ? { statusCode: status, message: body }
            : body,
        );
      return;
    }
    const mapped = map(exception);
    if (mapped) {
      response.status(mapped.status).json({
        statusCode: mapped.status,
        error: mapped.error,
        message: mapped.message,
      });
      return;
    }
    this.logger.error(
      'unhandled error',
      exception instanceof Error ? exception.stack : String(exception),
    );
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: 500,
      error: 'Internal Server Error',
      message: 'Something went wrong',
    });
  }
}

function map(
  error: unknown,
): { status: number; error: string; message: string } | null {
  if (error instanceof EntityNotFoundError) {
    return { status: 404, error: 'Not Found', message: 'Not found' };
  }
  if (error instanceof InvalidDataError) {
    return { status: 400, error: 'Bad Request', message: error.message };
  }
  if (error instanceof SlotUnavailableError) {
    return { status: 409, error: 'Conflict', message: error.message };
  }
  if (error instanceof ConflictError) {
    return { status: 409, error: 'Conflict', message: error.message };
  }
  return null;
}
