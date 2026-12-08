import type { CustomFormField, Player } from '../types';

export const normalizeAnswer = (value: string) => value.trim().normalize('NFC').toLowerCase();
export const answerText = (value: unknown) =>
  typeof value === 'boolean' ? (value ? 'Yes' : 'No')
    : typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';

export function formStatus(player: Player) {
  if (player.registrationSource === 'FORM') return 'submitted';
  if (player.registrationSource === 'MANUAL' || player.registrationSource === 'IMPORT') return 'no-form';
  // Public registration recorded payment metadata even for fee-exempt forms.
  if (player.id.startsWith('ply-reg-') || (player.registeredAt && player.paymentAmount != null && player.paymentStatus)) return 'submitted';
  if (/^ply-(?:csv-|\d)/.test(player.id)) return 'no-form';
  return 'unknown';
}

const submissionDay = new Intl.DateTimeFormat('en', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});
const submissionLabel = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short',
});

export function submissionTime(player: Player) {
  return formStatus(player) === 'submitted' ? Date.parse(player.registeredAt || '') : NaN;
}

export function dateKey(time: number) {
  if (!Number.isFinite(time)) return '';
  const parts = submissionDay.formatToParts(time);
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type)?.value).join('-');
}

export function formatSubmission(time: number) {
  return Number.isFinite(time) ? submissionLabel.format(time) : '';
}

export interface AnswerField {
  id: string;
  label: string;
  read: (player: Player) => string;
  options?: string[];
}

export function answerOptions(values: string[]) {
  const unique = new Map<string, string>();
  values.filter(Boolean).forEach(value => unique.set(normalizeAnswer(value), value));
  return [...unique.values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

export function registrationFields(customFields: CustomFormField[], players: Player[]): AnswerField[] {
  const fields: AnswerField[] = [
    { id: 'email', label: 'Email', read: player => answerText(player.email) },
    { id: 'city', label: 'City', read: player => answerText(player.city) },
    { id: 'batting', label: 'Batting style', read: player => answerText(player.battingStyle), options: [] },
    { id: 'bowling', label: 'Bowling style', read: player => answerText(player.bowlingStyle), options: [] },
    ...(['matches', 'runs', 'wickets', 'strikeRate'] as const).map((key, index) => ({
      id: key, label: ['Matches', 'Runs', 'Wickets', 'Strike rate'][index],
      read: (player: Player) => answerText(player.stats?.[key]), options: [],
    })),
    { id: 'photo', label: 'Player photo', read: player => presence(player.photoUrl && !player.photoUrl.includes('player-placeholder')), options: ['Uploaded'] },
    { id: 'receipt', label: 'Payment screenshot', read: player => presence(player.paymentScreenshotUrl), options: ['Uploaded'] },
    { id: 'utr', label: 'Payment UTR', read: player => answerText(player.paymentUtr) },
    { id: 'payment', label: 'Payment status', read: player => answerText(player.paymentStatus), options: ['VERIFIED', 'PAID', 'PENDING', 'EXEMPT'] },
  ];
  const knownFields = new Map(customFields.map(field => [field.id, field]));
  const savedKeys = players.flatMap(player => Object.keys(player.customData || {}));
  const customKeys = new Set([...customFields.filter(field => field.enabled).map(field => field.id), ...savedKeys]);
  for (const key of customKeys) {
    const field = knownFields.get(key);
    const read = (player: Player) => {
      const value: unknown = player.customData?.[key];
      return field?.type === 'file' || (typeof value === 'string' && /^(data:|\/api\/tournaments\/.+\/media\/custom\/)/.test(value))
        ? presence(value) : answerText(value);
    };
    const options = field?.type === 'select' ? field.options || []
      : field?.type === 'checkbox' ? ['Yes', 'No']
        : field?.type === 'file' || field?.type === 'number' ? [] : undefined;
    fields.push({ id: `custom:${key}`, label: field?.label || key, read, options });
  }
  return fields.map(field => field.options ? {
    ...field, options: answerOptions([...field.options, ...players.map(field.read)]),
  } : field);
}

function presence(value: unknown) {
  return value ? 'Uploaded' : '';
}
