import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { ParentAuthModule } from './auth/parent-auth.module.js';
import { ChildrenModule } from './children/children.module.js';
import { GeofencesModule } from './geofences/geofences.module.js';
import { LocationModule } from './location/location.module.js';
import { RateLimitsModule } from './rate-limits/rate-limits.module.js';

@Module({
  imports: [
    ParentAuthModule,
    ChildrenModule,
    GeofencesModule,
    LocationModule,
    RateLimitsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
