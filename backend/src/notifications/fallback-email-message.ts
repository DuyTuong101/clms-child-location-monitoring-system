import { displayTime } from './display-time.js';
import type { EmailMessage } from './email-sender.js';

export type FallbackEmailEvent = (
  { alertId: string; warningId: null } | { alertId: null; warningId: string }
) & {
  recipient: string;
  childId: string;
  childName: string;
  reportedAt: number | null;
  lastPositionAt: number | null;
  lat: number | null;
  lon: number | null;
};

function mapLink(lat: number, lon: number): string {
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`;
}

function positionParagraphs(
  label: string,
  event: FallbackEmailEvent,
): string[] {
  const { lat, lon } = event;
  if (lat === null || lon === null) {
    return [];
  }
  return [`${label}: ${lat}, ${lon}\nMap: ${mapLink(lat, lon)}`];
}

export function fallbackEmailMessage(
  event: FallbackEmailEvent,
  websiteUrl: string,
): EmailMessage {
  const { childName } = event;
  const profile = `Open ${childName}'s profile: ${websiteUrl}/dashboard/children/${encodeURIComponent(event.childId)}`;
  if (event.alertId !== null) {
    const reportedAt =
      event.reportedAt === null ? '' : ` at ${displayTime(event.reportedAt)}`;
    return {
      to: event.recipient,
      subject: `CLMS: ${childName} is outside the allowed area`,
      text: [
        `${childName} was outside the allowed area${reportedAt}.`,
        ...positionParagraphs('Location when the alert started', event),
        'CLMS could not deliver this alert to your browser.',
        profile,
      ].join('\n\n'),
    };
  }
  const lastUpdate =
    event.lastPositionAt === null
      ? 'No location has been received.'
      : `Last update ${displayTime(event.lastPositionAt)}.`;
  return {
    to: event.recipient,
    subject: `CLMS: location updates stopped for ${childName}`,
    text: [
      `Location updates for ${childName} stopped. ${lastUpdate}`,
      ...positionParagraphs('Last known location', event),
      `CLMS cannot tell where ${childName} is now.`,
      'CLMS could not deliver this warning to your browser.',
      profile,
    ].join('\n\n'),
  };
}
