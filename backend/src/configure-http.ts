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

export const PARENT_AUTH_ROUTE = 'auth';
export const CHILDREN_ROUTE = 'children';
const parentApiPaths = [PARENT_AUTH_ROUTE, CHILDREN_ROUTE].map(
  (route) => `/${route}`,
);

@Catch()
class ParentApiExceptionFilter extends BaseExceptionFilter {
  private readonly logger = new Logger(ParentApiExceptionFilter.name);

  override catch(exception: unknown, host: ArgumentsHost): void {
    const path = host.switchToHttp().getRequest<Request>().path.toLowerCase();
    const isParentApi = parentApiPaths.some(
      (root) => path === root || path.startsWith(`${root}/`),
    );
    const isMalformedRequest =
      exception instanceof BadRequestException &&
      (exception.cause instanceof SyntaxError ||
        exception.cause instanceof URIError);
    if (!isParentApi && !isMalformedRequest) {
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
  app.use(parentApiPaths, disableCaching);
  app.enableCsrfProtection();
  app.useGlobalFilters(new ParentApiExceptionFilter(app.getHttpAdapter()));
  app.useGlobalPipes(
    new StandardSchemaValidationPipe({
      exceptionFactory: () => new BadRequestException(),
    }),
  );
}
