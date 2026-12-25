/** HTML pentru imagini locale cu zoom din două degete, în WebView-ul Android. */

const escapeAttribute = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function page(body: string, css: string, background: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=6, user-scalable=yes">
<style>html,body{margin:0;padding:0;background:${background}}img{display:block}${css}</style>
</head><body>${body}</body></html>`;
}

/** Paginile una sub alta, pe toată lățimea. */
export function zoomablePagesHtml(uris: string[], background: string): string {
  const images = uris.map(u => `<img src="${escapeAttribute(u)}">`).join('');
  return page(images, 'img{width:100%;margin-bottom:8px}', background);
}

/** O singură poză, încadrată întreagă în ecran. */
export function zoomableImageHtml(uri: string, background: string): string {
  return page(
    `<img src="${escapeAttribute(uri)}">`,
    'img{width:100vw;height:100vh;object-fit:contain}',
    background
  );
}

/**
 * Anunță mărirea curentă la fiecare schimbare (`onMessage`). Se dă ca `injectedJavaScript`;
 * pagina conține doar poza locală, deci alt script nu are de unde rula.
 */
export const REPORT_ZOOM_JS = `(function () {
  var view = window.visualViewport;
  if (!view) return;
  view.addEventListener('resize', function () {
    window.ReactNativeWebView.postMessage(String(view.scale));
  });
})(); true;`;
