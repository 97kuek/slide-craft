import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';

const mib = 1024 * 1024;
const width = 1280;
const height = 720;
const assets = new URL('./pdfjs/', import.meta.url);
GlobalWorkerOptions.workerSrc = new URL('pdf.worker.mjs', assets).href;

const css = `html,body{margin:0;background:#eee}
.deck>section.slide{position:relative;width:${width}px;height:${height}px;margin:0 auto 24px;overflow:hidden;background:white}
.pdf-import>img{display:block;width:100%;height:100%;object-fit:contain}
.deck>section.slide:not(.pdf-import){box-sizing:border-box;padding:60px;color:#1b1b1b;font:24px sans-serif}
.deck>section.slide:not(.pdf-import) .ttl{font-size:42px;font-weight:bold}
.deck>section.slide:not(.pdf-import) .lead,.deck>section.slide:not(.pdf-import) .body{margin-top:24px}`;

export async function importPdf(file) {
  if (file.size > 20 * mib) throw new Error('読み込めるPDFは20 MBまでです。');
  const task = getDocument({
    data: await file.arrayBuffer(), cMapUrl: new URL('cmaps/', assets).href,
    standardFontDataUrl: new URL('standard_fonts/', assets).href,
    useWasm: false, enableXfa: false, maxImageSize: 16_000_000,
  });
  try {
    const pdf = await task.promise;
    if (!pdf.numPages || pdf.numPages > 100) throw new Error('読み込めるPDFは100ページまでです。');
    const name = file.name.slice(0, -4).slice(0, 235) + '.html';
    const out = document.implementation.createHTMLDocument(name);
    out.documentElement.lang = 'ja';
    const charset = out.createElement('meta');
    charset.setAttribute('charset', 'utf-8');
    const style = out.createElement('style');
    style.textContent = css;
    out.head.prepend(charset);
    out.head.append(style);
    const deck = out.createElement('main');
    deck.className = 'deck';
    out.body.append(deck);
    let bytes = 0;
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const raw = page.getViewport({ scale: 1 });
      if (!raw.width || !raw.height) throw new Error('PDFのページサイズを読み取れませんでした。');
      const viewport = page.getViewport({ scale: Math.min(1920 / raw.width, 1080 / raw.height) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport, annotationMode: 0 }).promise;
      const data = canvas.toDataURL('image/jpeg', .91);
      canvas.width = canvas.height = 0;
      page.cleanup();
      bytes += data.length;
      if (bytes > 11 * mib) throw new Error('変換後のHTMLが12 MBを超えます。PDFを分割して読み込んでください。');
      const slide = out.createElement('section');
      slide.className = 'slide pdf-import';
      const image = out.createElement('img');
      image.src = data;
      image.alt = number + 'ページ目';
      slide.append(image);
      deck.append(slide);
    }
    return { html: '<!doctype html>\n' + out.documentElement.outerHTML, name, source: '/pdf-imported.html' };
  } catch (error) {
    if (error.name === 'PasswordException') throw new Error('パスワード付きPDFは、ロックを解除してから読み込んでください。');
    if (/^PDF|読み込めるPDF|^変換後/.test(error.message)) throw error;
    throw new Error('PDFを読み込めませんでした。ファイルの形式や破損の有無を確認してください。');
  } finally {
    await task.destroy();
  }
}
