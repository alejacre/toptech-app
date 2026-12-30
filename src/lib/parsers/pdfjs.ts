/**
 * Load pdf.js for the browser parsers. Always the legacy build (and the legacy
 * worker, see the `pdf:worker` script): the default build touches
 * `Iterator.prototype` on import, which Safari before 18.4 does not have, so
 * every PDF upload failed there with "Can't find variable: Iterator"
 * (seen in the error log).
 */
export async function loadPdfJs() {
  const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  if (typeof window !== 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc = `/pdf.worker.min.mjs?v=${pdfjsLib.version}`;
  }
  return pdfjsLib;
}
