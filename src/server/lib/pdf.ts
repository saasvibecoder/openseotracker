/**
 * Minimal PDF writer (Phase 5).
 *
 * Produces a small, valid single-document PDF with Helvetica text lines —
 * no dependencies. Text-only layout is a documented limitation: the PDF is a
 * summary report, not a styled document. A future rendering integration can
 * replace this without changing callers.
 */

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 54;
const LINE_HEIGHT = 16;
const MAX_LINES = 60;

function escapePdfText(text: string): string {
  return text
    .replace(/[^\x20-\x7E]/g, '?')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

interface PageContent {
  lines: string[];
}

function pageStream(lines: string[]): string {
  const parts: string[] = ['BT'];
  let y = PAGE_HEIGHT - MARGIN;
  let index = 0;
  for (const line of lines.slice(0, MAX_LINES)) {
    const font = index === 0 ? '/F2 14 Tf' : '/F1 10 Tf';
    parts.push(`${font}`, `1 0 0 1 ${MARGIN} ${y} Tm`, `(${escapePdfText(line)}) Tj`);
    y -= index === 0 ? LINE_HEIGHT + 8 : LINE_HEIGHT;
    index += 1;
  }
  parts.push('ET');
  return parts.join('\n');
}

/** Builds a PDF from titled sections. Returns the file as a byte string. */
export function buildPdf(
  title: string,
  sections: { heading: string; lines: string[] }[],
): Uint8Array {
  const pages: PageContent[] = [];
  let current: PageContent = { lines: [title] };
  pages.push(current);

  for (const section of sections) {
    const sectionLines = ['', section.heading, ...section.lines];
    for (const line of sectionLines) {
      if (current.lines.length >= MAX_LINES - 2) {
        current = { lines: [`${title} (cont.)`] };
        pages.push(current);
      }
      current.lines.push(line);
    }
  }

  const objects: string[] = [];
  const pageObjectIds = pages.map((_, i) => 4 + i * 2);

  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(
    `<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`,
  );
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  pages.forEach((page, i) => {
    const contentId = pageObjectIds[i]! + 1;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 ${3 + pages.length * 2 + 1} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    const stream = pageStream(page.lines);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${offset.toString().padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  return new TextEncoder().encode(pdf);
}
