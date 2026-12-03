import { Body, Controller, Get, Module, Param, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import { CHILDREN_ROUTE } from '../configure-http.js';
import { DatabaseModule } from '../database/sqlite-database.js';
import { ChildGeofences } from './child-geofences.js';
import { circleBody } from './circle.js';
import { polygonBody } from './polygon.js';

const geofenceBody = z.discriminatedUnion('type', [circleBody, polygonBody]);
const monitoringBody = z.strictObject({ enabled: z.boolean() });

@Controller(`${CHILDREN_ROUTE}/:id/geofence`)
class ChildGeofenceController {
  constructor(private readonly geofences: ChildGeofences) {}

  @Get()
  get(@CurrentUser('id') parentId: string, @Param('id') childId: string) {
    return this.geofences.get({ parentId, childId });
  }

  @Put()
  save(
    @CurrentUser('id') parentId: string,
    @Param('id') childId: string,
    @Body({ schema: geofenceBody }) geofence: z.infer<typeof geofenceBody>,
  ) {
    return this.geofences.save({ parentId, childId }, geofence);
  }

  @Put('monitoring')
  setMonitoring(
    @CurrentUser('id') parentId: string,
    @Param('id') childId: string,
    @Body({ schema: monitoringBody })
    { enabled }: z.infer<typeof monitoringBody>,
  ) {
    return this.geofences.setMonitoring({ parentId, childId }, enabled);
  }
}

@Module({
  imports: [DatabaseModule],
  controllers: [ChildGeofenceController],
  providers: [ChildGeofences],
  exports: [ChildGeofences],
})
export class GeofencesModule {}
