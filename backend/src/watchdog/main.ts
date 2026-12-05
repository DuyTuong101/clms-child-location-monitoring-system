import { NestFactory } from '@nestjs/core';
import { WatchdogModule } from './watchdog.module.js';

const watchdog = await NestFactory.createApplicationContext(WatchdogModule);
watchdog.enableShutdownHooks();
