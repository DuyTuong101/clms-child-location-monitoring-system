import { Module } from '@nestjs/common';
import { ParentAuthModule } from './auth/parent-auth.module.js';
import { ChildrenModule } from './children/children.module.js';
import { GeofencesModule } from './geofences/geofences.module.js';
import { HealthModule } from './health/health.module.js';
import { LocationModule } from './location/location.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { RateLimitsModule } from './rate-limits/rate-limits.module.js';

@Module({
  imports: [
    ParentAuthModule,
    ChildrenModule,
    GeofencesModule,
    HealthModule,
    LocationModule,
    NotificationsModule,
    RateLimitsModule,
  ],
})
export class AppModule {}
