import type { EmailMessage } from './email-sender.js';

export type FallbackEmailSubject = (
  { alertId: string; warningId: null } | { alertId: null; warningId: string }
) & {
  recipient: string;
  childId: string;
  childName: string;
  reportedAt: number | null;
  lastPositionAt: number | null;
};

function utcTime(time: number): string {
  return `${new Date(time).toISOString().slice(0, 19).replace('T', ' ')} UTC`;
}

export function fallbackEmailMessage(
  subject: FallbackEmailSubject,
  websiteUrl: string,
): EmailMessage {
  const { childName } = subject;
  const profile = `Open ${childName}'s profile: ${websiteUrl}/dashboard/children/${encodeURIComponent(subject.childId)}`;
  if (subject.alertId !== null) {
    const reportedAt =
      subject.reportedAt === null ? '' : ` at ${utcTime(subject.reportedAt)}`;
    return {
      to: subject.recipient,
      subject: `CLMS: ${childName} is outside the allowed area`,
      text: [
        `${childName} was outside the allowed area${reportedAt}.`,
        'CLMS could not deliver this alert to your browser.',
        profile,
      ].join('\n\n'),
    };
  }
  const lastUpdate =
    subject.lastPositionAt === null
      ? 'No location has been received.'
      : `Last update ${utcTime(subject.lastPositionAt)}.`;
  return {
    to: subject.recipient,
    subject: `CLMS: location updates stopped for ${childName}`,
    text: [
      `Location updates for ${childName} stopped. ${lastUpdate}`,
      `CLMS cannot tell where ${childName} is now.`,
      'CLMS could not deliver this warning to your browser.',
      profile,
    ].join('\n\n'),
  };
}
