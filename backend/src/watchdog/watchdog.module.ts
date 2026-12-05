import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/sqlite-database.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { MonitoringWatchdog } from './monitoring-watchdog.js';

@Module({
  imports: [DatabaseModule, NotificationsModule],
  providers: [MonitoringWatchdog],
})
export class WatchdogModule {}
