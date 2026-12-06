import { Body, Controller, Get, Module, Param, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import type { AuditAction } from '../audit/audit-records.js';
import { Audited, AuditedRead } from '../audit/audited.js';
import { CHILDREN_ROUTE, NOTIFICATIONS_ROUTE } from '../configure-http.js';
import { DatabaseModule } from '../database/sqlite-database.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { ChildGeofences } from './child-geofences.js';
import { circleBody } from './circle.js';
import { polygonBody } from './polygon.js';
import { PrimaryGeofenceChecker } from './primary-geofence-checker.js';
import { SecondaryGeofenceChecker } from './secondary-geofence-checker.js';

const geofenceBody = z.discriminatedUnion('type', [circleBody, polygonBody]);
const monitoringBody = z.strictObject({ enabled: z.boolean() });

function monitoringAction(body: unknown): AuditAction {
  const parsed = monitoringBody.safeParse(body);
  if (!parsed.success) {
    return 'MONITORING_UPDATE';
  }
  return parsed.data.enabled ? 'MONITORING_ENABLE' : 'MONITORING_DISABLE';
}

@Controller(`${CHILDREN_ROUTE}/:id/geofence`)
class ChildGeofenceController {
  constructor(private readonly geofences: ChildGeofences) {}

  @Get()
  @AuditedRead('GEOFENCE_READ')
  get(@CurrentUser('id') parentId: string, @Param('id') childId: string) {
    return this.geofences.get({ parentId, childId });
  }

  @Put()
  @Audited('GEOFENCE_SAVE')
  save(
    @CurrentUser('id') parentId: string,
    @Param('id') childId: string,
    @Body({ schema: geofenceBody }) geofence: z.infer<typeof geofenceBody>,
  ) {
    return this.geofences.save({ parentId, childId }, geofence);
  }

  @Put('monitoring')
  @Audited(monitoringAction)
  setMonitoring(
    @CurrentUser('id') parentId: string,
    @Param('id') childId: string,
    @Body({ schema: monitoringBody })
    { enabled }: z.infer<typeof monitoringBody>,
  ) {
    return this.geofences.setMonitoring({ parentId, childId }, enabled);
  }
}

@Controller(`${NOTIFICATIONS_ROUTE}/alerts`)
class OpenAlertsController {
  constructor(private readonly geofences: ChildGeofences) {}

  @Get()
  list(@CurrentUser('id') parentId: string) {
    return this.geofences.openAlerts(parentId);
  }
}

@Module({
  imports: [DatabaseModule, NotificationsModule],
  controllers: [ChildGeofenceController, OpenAlertsController],
  providers: [ChildGeofences, PrimaryGeofenceChecker, SecondaryGeofenceChecker],
  exports: [ChildGeofences],
})
export class GeofencesModule {}
