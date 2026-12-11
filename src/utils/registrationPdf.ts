import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import { readExportImage } from '../../shared/exportImage.js';
import type { Player } from '../types';

const margin = 24;
const fontSize = 9;
const rowHeight = 82;
const headings = [
  'Lot Number', 'Name', 'Role', 'Mobile', 'Base Price', 'Batting Style',
  'Bowling Style', 'Runs', 'Matches', 'Wickets', 'Strike Rate', 'Player Photo',
];
const widths = [43, 108, 80, 68, 54, 99, 99, 37, 49, 41, 45, 70];

async function photoThumbnail(source: string) {
  const data = await readExportImage(source);
  if (!data) return null;

  const photo = new Image();
  photo.src = data;
  await photo.decode();

  const scale = Math.min(1, 192 / photo.naturalWidth, 208 / photo.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(photo.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(photo.naturalHeight * scale));
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(photo, 0, 0, canvas.width, canvas.height);
  return { data: canvas.toDataURL('image/jpeg', 0.85), width: canvas.width, height: canvas.height };
}

// Use browser text shaping for scripts outside the built-in PDF font.
function drawUnicodeText(pdf: jsPDF, value: string, x: number, y: number, width: number) {
  const canvas = document.createElement('canvas');
  const scale = 3;
  canvas.width = Math.floor(width * scale);
  const context = canvas.getContext('2d')!;
  const font = `${fontSize * scale}px sans-serif`;
  context.font = font;
  const lines: string[] = [];
  let line = '';
  for (const word of value.trim().split(/\s+/u)) {
    const next = line ? `${line} ${word}` : word;
    if (line && context.measureText(next).width > canvas.width) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  lines.push(line);

  const lineHeight = 12 * scale;
  canvas.height = lines.length * lineHeight;
  context.font = font;
  context.fillStyle = '#18252f';
  context.textBaseline = 'middle';
  lines.forEach((text, index) => context.fillText(text, 0, (index + 0.5) * lineHeight, canvas.width));
  const height = Math.min(rowHeight - 8, canvas.height / scale);
  pdf.addImage(canvas.toDataURL('image/png'), 'PNG', x, y - height / 2, width, height);
}

export async function downloadLandscapeRegistrations(players: Player[]) {
  if (!players.length) throw new Error('No players match the current filters.');

  const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4', compress: true });
  pdf.setProperties({ title: 'Player Registrations' });

  const photos: Awaited<ReturnType<typeof photoThumbnail>>[] = [];
  for (let start = 0; start < players.length; start += 6) {
    const batch = players.slice(start, start + 6);
    photos.push(...await Promise.all(batch.map(player => photoThumbnail(player.photoUrl))));
  }

  const rows = players.map(player => [
    player.lotOrder, player.name, player.role, player.mobile, player.basePrice,
    player.battingStyle, player.bowlingStyle, player.stats?.runs, player.stats?.matches,
    player.stats?.wickets, player.stats?.strikeRate, '',
  ].map(value => String(value ?? '')));

  autoTable(pdf, {
    head: [headings],
    body: rows,
    margin: { top: 36, bottom: 30, left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize, cellPadding: 4, valign: 'middle', textColor: [24, 37, 47], lineWidth: 0.35 },
    headStyles: { fillColor: [235, 239, 243], textColor: [24, 37, 47] },
    bodyStyles: { minCellHeight: rowHeight },
    columnStyles: Object.fromEntries(widths.map((width, index) => [index, { cellWidth: width }])),
    rowPageBreak: 'avoid',
    didParseCell({ cell, section }) {
      if (section === 'body' && /[^\x00-\x7f]/u.test(String(cell.raw))) cell.text = [];
    },
    didDrawCell({ cell, column, row, section }) {
      if (section !== 'body') return;
      const centerY = cell.y + cell.height / 2;
      const value = rows[row.index]?.[column.index] ?? '';
      if (/[^\x00-\x7f]/u.test(value)) {
        drawUnicodeText(pdf, value, cell.x + 4, centerY, cell.width - 8);
      }
      if (column.index !== 11) return;
      const photo = photos[row.index];
      if (!photo) return;
      const scale = Math.min((cell.width - 8) / photo.width, (cell.height - 8) / photo.height);
      const width = photo.width * scale;
      const height = photo.height * scale;
      pdf.addImage(photo.data, 'JPEG', cell.x + (cell.width - width) / 2, centerY - height / 2, width, height);
    },
    didDrawPage({ pageNumber }) {
      pdf.setFontSize(9);
      pdf.setTextColor(70);
      pdf.text('Player Registrations', margin, 23);
      pdf.text(String(pageNumber), pdf.internal.pageSize.getWidth() - margin,
        pdf.internal.pageSize.getHeight() - 15, { align: 'right' });
    },
  });

  pdf.save('Registrations_Landscape.pdf');
}
