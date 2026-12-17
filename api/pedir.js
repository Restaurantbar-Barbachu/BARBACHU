// /api/pedir — redirige a WhatsApp sin exponer el número en el HTML ni en el repo.
// El número vive en la variable de entorno WA_NUMBER (Vercel → Settings → Environment Variables).
/**
 * @param {{ method?: string; url?: string }} req
 * @param {{ statusCode: number; setHeader: (name: string, value: string) => void; end: (body?: string) => void }} res
 */
export default function handler(req, res) {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      res.statusCode = 405;
      return res.end('Método no permitido');
    }

    const number = String(process.env.WA_NUMBER || '').replace(/\D/g, '');
    if (number.length < 10 || number.length > 15) {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.end('Pedidos por WhatsApp no disponibles por el momento.');
    }

    const url = new URL(req.url, 'https://barbachu.local');
    const rawText = String(url.searchParams.get('t') || 'Hola, quiero consultar el menú de Barbachu').replace(/\r\n?/g, '\n');
    let sanitized = '';
    for (let i = 0; i < rawText.length; i += 1) {
      const code = rawText.charCodeAt(i);
      if (code === 10 || (code >= 32 && code !== 127)) {
        sanitized += rawText[i];
      } else {
        sanitized += ' ';
      }
    }
    let text = sanitized.replace(/\n{3,}/g, '\n\n').trim();
    if (text.length > 1800) {
      // Never cut silently: keep the start and the end (totals/delivery
      // data) and mark the omission visibly.
      const marker = '\n… (mensaje recortado por longitud; confirma el resto por WhatsApp) …\n';
      text = text.slice(0, 1100) + marker + text.slice(-(1800 - 1100 - marker.length));
    }
    if (!text) text = 'Hola, quiero consultar el menú de Barbachu';

    res.statusCode = 302;
    res.setHeader('Location', 'https://wa.me/' + number + '?text=' + encodeURIComponent(text));
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return res.end();
  } catch {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.end('Error al abrir WhatsApp.');
  }
}
