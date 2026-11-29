import { STATUS_CODES } from 'node:http';
import {
  type ArgumentsHost,
  BadRequestException,
  Catch,
  HttpException,
  HttpStatus,
  type INestApplication,
  Logger,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Request, RequestHandler } from 'express';

@Catch()
class ParentApiExceptionFilter extends BaseExceptionFilter {
  private readonly logger = new Logger(ParentApiExceptionFilter.name);

  override catch(exception: unknown, host: ArgumentsHost): void {
    const request = host.switchToHttp().getRequest<Request>();
    if (!/^\/(auth|children)(\/|$)/i.test(request.path)) {
      super.catch(exception, host);
      return;
    }

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;
    if (status >= 500) {
      this.logger.error(`Parent API request failed with status ${status}.`);
    }

    // Parser errors can contain fragments of the submitted JSON. Discard the payload and cause.
    super.catch(
      new HttpException(STATUS_CODES[status] ?? 'Request failed', status),
      host,
    );
  }
}

export function configureHttp(app: INestApplication): void {
  const disableCaching: RequestHandler = (_request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  };
  app.use(['/auth', '/children'], disableCaching);
  app.enableCsrfProtection();
  app.useGlobalFilters(new ParentApiExceptionFilter(app.getHttpAdapter()));
  app.useGlobalPipes(
    new StandardSchemaValidationPipe({
      exceptionFactory: () => new BadRequestException(),
    }),
  );
}
