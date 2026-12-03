import PDFDocument from 'pdfkit';

export type ExportFormat = 'json' | 'csv' | 'pdf';

export const EXPORT_FORMATS: readonly ExportFormat[] = ['json', 'csv', 'pdf'];

export function isExportFormat(value: unknown): value is ExportFormat {
  return (
    typeof value === 'string' &&
    (EXPORT_FORMATS as readonly string[]).includes(value)
  );
}

type Row = { section: string; field: string; value: string };

function scalar(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return value;
  return JSON.stringify(value) ?? '';
}

function flatten(data: Record<string, unknown>): Row[] {
  const rows: Row[] = [];

  const walk = (section: string, node: unknown, prefix = ''): void => {
    if (Array.isArray(node)) {
      node.forEach((item, index) =>
        walk(section, item, `${prefix}[${index + 1}]`),
      );
      return;
    }
    if (node && typeof node === 'object') {
      for (const [key, value] of Object.entries(
        node as Record<string, unknown>,
      )) {
        walk(section, value, prefix ? `${prefix}.${key}` : key);
      }
      return;
    }
    rows.push({ section, field: prefix, value: scalar(node) });
  };

  for (const [section, node] of Object.entries(data)) {
    walk(section, node);
  }
  return rows;
}

function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function toCsv(data: Record<string, unknown>): string {
  const lines = ['Section,Field,Value'];
  for (const row of flatten(data)) {
    lines.push(
      [csvCell(row.section), csvCell(row.field), csvCell(row.value)].join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

const SECTION_TITLES: Record<string, string> = {
  meta: 'About this export',
  account: 'Account',
  linkedProviders: 'Linked sign-in methods',
  twoFactor: 'Two-factor authentication',
  sessions: 'Session history',
};

export async function toPdf(data: Record<string, unknown>): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 54,
    info: { Title: 'NexusCampus data export' },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const finished = new Promise<void>((resolve) =>
    doc.on('end', () => resolve()),
  );

  doc
    .font('Helvetica-Bold')
    .fontSize(20)
    .fillColor('#1a1a2e')
    .text('NexusCampus');
  doc
    .font('Helvetica')
    .fontSize(11)
    .fillColor('#555555')
    .text('Personal data export');
  doc.moveDown(1.2);

  const rows = flatten(data);
  let currentSection = '';
  for (const row of rows) {
    if (row.section !== currentSection) {
      currentSection = row.section;
      doc.moveDown(0.8);
      doc
        .font('Helvetica-Bold')
        .fontSize(13)
        .fillColor('#1a1a2e')
        .text(SECTION_TITLES[currentSection] ?? currentSection);
      doc.moveDown(0.2);
    }
    doc
      .font('Helvetica-Bold')
      .fontSize(10)
      .fillColor('#333333')
      .text(`${row.field}: `, { continued: true });
    doc
      .font('Helvetica')
      .fillColor('#111111')
      .text(row.value || '—');
  }

  doc.end();
  await finished;
  return Buffer.concat(chunks);
}
