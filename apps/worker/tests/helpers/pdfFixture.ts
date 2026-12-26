function pdfEscape(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/**
 * Generates a real, syntactically valid PDF 1.4 buffer with arbitrary text pages
 * so tests can exercise actual `unpdf`/PDF.js extraction without committing binary fixtures.
 */
export function buildTextPdf(pageTexts: string[]): Buffer {
  const objects: string[] = [];
  const addObj = (body: string): number => {
    objects.push(body);
    return objects.length;
  };

  const fontId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const pagesId = addObj(''); // placeholder
  const pageIds: number[] = [];

  for (const rawText of pageTexts) {
    const trimmed = rawText.trim();
    const contentLines: string[] = [];
    if (trimmed.length > 0) {
      contentLines.push('BT');
      contentLines.push('/F1 12 Tf');
      contentLines.push('50 750 Td');
      const lines = trimmed.split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (i > 0) contentLines.push('0 -16 Td');
        contentLines.push(`(${pdfEscape(lines[i]!)}) Tj`);
      }
      contentLines.push('ET');
    }
    const stream = contentLines.join('\n');
    const contentId = addObj(
      `<< /Length ${Buffer.byteLength(stream, 'ascii')} >>\nstream\n${stream}\nendstream`,
    );
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);

  let output = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(output, 'ascii'));
    output += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }

  const xrefOffset = Buffer.byteLength(output, 'ascii');
  output += `xref\n0 ${objects.length + 1}\n`;
  output += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    output += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  output += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(output, 'ascii');
}

export function deterministicVector(seed: number, dimensions = 768): number[] {
  const vec = new Array<number>(dimensions).fill(0);
  vec[seed % dimensions] = 1;
  vec[(seed + 1) % dimensions] = 0.25;
  return vec;
}
