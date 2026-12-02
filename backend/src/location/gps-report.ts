import { z } from 'zod';

const identifier = z.string().refine((value) => value.trim().length > 0);

const gps = z.object({
  value: z.object({
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
  }),
  updated_at: z.iso
    .datetime()
    .regex(/T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/)
    .transform((value) => Date.parse(value)),
});

export const gpsReport = z
  .object({
    event_id: identifier,
    device_id: identifier,
    thing_id: identifier,
    values: z.array(z.looseObject({ name: z.string() })),
  })
  .transform(({ event_id, device_id, thing_id, values }, context) => {
    const gpsEntries = values.filter(({ name }) => name === 'Gps');
    const result = gps.safeParse(gpsEntries[0]);
    if (gpsEntries.length !== 1 || !result.success) {
      context.addIssue({
        code: 'custom',
        message: 'Expected one valid Gps entry.',
      });
      return z.NEVER;
    }

    return {
      eventId: event_id,
      deviceId: device_id,
      thingId: thing_id,
      ...result.data.value,
      updatedAt: result.data.updated_at,
    };
  });

export type GpsReport = z.output<typeof gpsReport>;
