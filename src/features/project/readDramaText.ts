import { strFromU8, unzipSync } from 'fflate';

const TEXT_EXTENSIONS = ['.txt', '.md', '.markdown', '.text'];
const DOCX_EXTENSIONS = ['.docx'];

function extensionOf(name: string) {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot).toLowerCase();
}

/** 读取 PDF：按页抽取文本层，扫描件（无文本层）会返回空字符串由调用方提示。 */
async function readPdf(file: File): Promise<string> {
  const [{ getDocument, GlobalWorkerOptions }, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  GlobalWorkerOptions.workerSrc = worker.default;
  const data = new Uint8Array(await file.arrayBuffer());
  const document = await getDocument({ data, isEvalSupported: false, useWorkerFetch: false }).promise;
  const pages: string[] = [];
  for (let index = 1; index <= document.numPages; index++) {
    const page = await document.getPage(index);
    const content = await page.getTextContent();
    const lines: string[] = [];
    let current = '';
    for (const item of content.items as { str?: string; hasEOL?: boolean }[]) {
      if (typeof item.str !== 'string') continue;
      current += item.str;
      if (item.hasEOL) { lines.push(current); current = ''; }
    }
    if (current) lines.push(current);
    pages.push(lines.join('\n'));
  }
  await document.destroy();
  return pages.join('\n\n');
}

export async function readDramaText(file: File): Promise<string> {
  const extension = extensionOf(file.name);
  if (TEXT_EXTENSIONS.includes(extension)) return file.text();
  if (extension === '.pdf') return readPdf(file);
  if (!DOCX_EXTENSIONS.includes(extension)) throw new Error('Unsupported file');

  const documentXml = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: (entry) => entry.name === 'word/document.xml',
  })['word/document.xml'];
  if (!documentXml) throw new Error('Invalid DOCX');
  const document = new DOMParser().parseFromString(strFromU8(documentXml), 'application/xml');
  if (document.getElementsByTagName('parsererror').length) throw new Error('Invalid DOCX XML');
  const namespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const paragraphs = Array.from(document.getElementsByTagNameNS(namespace, 'p'));
  return paragraphs.map((paragraph) => {
    let text = '';
    for (const element of Array.from(paragraph.getElementsByTagNameNS(namespace, '*'))) {
      if (element.localName === 't') text += element.textContent ?? '';
      if (element.localName === 'tab') text += '\t';
      if (element.localName === 'br' || element.localName === 'cr') text += '\n';
    }
    return text;
  }).join('\n');
}
