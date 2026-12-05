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
import type { Request, RequestHandler, Response } from 'express';
import {
  ArduinoWebhookAccess,
  arduinoWebhookPath,
  isArduinoWebhookPath,
} from './location/arduino-webhook-access.js';
import { TooManyRequestsException } from './rate-limits/too-many-requests.exception.js';

export const PARENT_AUTH_ROUTE = 'auth';
export const CHILDREN_ROUTE = 'children';
export const HEALTH_ROUTE = 'health';
export const NOTIFICATIONS_ROUTE = 'notifications';
const parentApiPaths = [
  PARENT_AUTH_ROUTE,
  CHILDREN_ROUTE,
  NOTIFICATIONS_ROUTE,
].map((route) => `/${route}`);
const noStorePaths = [...parentApiPaths, `/${HEALTH_ROUTE}`];

@Catch()
class ApiExceptionFilter extends BaseExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  override catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    if (exception instanceof TooManyRequestsException) {
      http
        .getResponse<Response>()
        .setHeader('Retry-After', exception.retryAfterSeconds);
    }
    const path = http.getRequest<Request>().path.toLowerCase();
    const isParentApi = parentApiPaths.some(
      (root) => path === root || path.startsWith(`${root}/`),
    );
    const isWebhook = isArduinoWebhookPath(path);
    const isMalformedRequest =
      exception instanceof BadRequestException &&
      (exception.cause instanceof SyntaxError ||
        exception.cause instanceof URIError);
    if (!isParentApi && !isWebhook && !isMalformedRequest) {
      super.catch(exception, host);
      return;
    }

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;
    if (status >= 500) {
      this.logger.error(`API request failed with status ${status}.`);
    }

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
  app.use(arduinoWebhookPath, app.get(ArduinoWebhookAccess).requireToken);
  app.use(noStorePaths, disableCaching);
  app.enableCsrfProtection();
  app.useGlobalFilters(new ApiExceptionFilter(app.getHttpAdapter()));
  app.useGlobalPipes(
    new StandardSchemaValidationPipe({
      exceptionFactory: () => new BadRequestException(),
    }),
  );
}
