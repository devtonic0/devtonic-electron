function externalURL(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (['https:', 'http:', 'mailto:'].includes(url.protocol)) return url.href;
  } catch { /* malformed URL */ }
  return null;
}

function protectNavigation(view, open) {
  function forward(value) {
    const url = externalURL(value);
    if (url) open(url);
  }
  view.on('will-navigate', (event, url) => {
    event.preventDefault();
    forward(url);
  });
  view.setWindowOpenHandler(({ url }) => {
    forward(url);
    return { action: 'deny' };
  });
}

module.exports = { externalURL, protectNavigation };
