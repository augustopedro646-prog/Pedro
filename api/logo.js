// LOGOTIPO E ÍCONES DA LOJA (produto comercial, trazido do Jabá em 03/12/2026).
// Numa instalação feita pelo primeiro uso (empresa.instalacaoPropria), os ícones do sistema (/favicon.ico, /icone-192.png,
// /icone-512.png) e o manifesto do aplicativo passam a ser DA LOJA DO CLIENTE: o logotipo enviado ou, sem logo, a inicial do nome.
// Na Gutto nada muda: passa direto pros arquivos de sempre. TEM que ser registrado ANTES do express.static no server.js.
const MAX_BYTES = 300 * 1024;
const ICONES = ['/favicon.ico', '/icone-192.png', '/icone-512.png'];

/** só PNG ou JPEG de verdade (confere os primeiros bytes). SVG enviado não entra: pode carregar script. */
function lerImagem(base64) {
  if (typeof base64 !== 'string' || !base64 || base64.length > Math.ceil(MAX_BYTES / 3) * 4 + 8 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length < 24 || bytes.length > MAX_BYTES) return null;
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { tipo: 'image/png', bytes };
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { tipo: 'image/jpeg', bytes };
  return null;
}

function inicial(nome) {
  const n = String(nome || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/^(loja|casa|atelie)\s+/i, '').replace(/[^A-Za-z0-9]/g, '');
  return (n[0] || 'L').toUpperCase();
}
function desenhoInicial(nome) {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200"><rect width="200" height="200" rx="40" fill="#E8664A"/><text x="100" y="134" font-family="Segoe UI,Arial,sans-serif" font-size="110" font-weight="700" text-anchor="middle" fill="#fff">${inicial(nome)}</text></svg>`);
}

function registrarLogo(app, { pool, empresa }) {
  async function dados() {
    const e = await empresa.atual();
    if (!e.instalacaoPropria) return null;
    let logo = null;
    if (e.temLogo) {
      const { rows } = await pool.query("SELECT valor FROM instalacao WHERE chave = 'logo'");
      logo = rows.length ? lerImagem(rows[0].valor && rows[0].valor.base64) : null;
    }
    return { e, imagem: logo || { tipo: 'image/svg+xml', bytes: desenhoInicial(e.marca || e.nomeComercial) } };
  }
  const enviar = (res, img) => {
    res.set({ 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" });
    res.type(img.tipo).send(img.bytes);
  };
  app.get(ICONES, async (req, res, next) => {
    let d = null;
    try { d = await dados(); } catch (e) { /* banco fora: segue com os arquivos de sempre */ }
    if (!d) return next();
    enviar(res, d.imagem);
  });
  app.get('/api/empresa/logo', async (req, res) => {
    let d = null;
    try { d = await dados(); } catch (e) { /* idem */ }
    if (!d) return res.status(404).json({ erro: 'Sem logotipo' });
    enviar(res, d.imagem);
  });
  app.get('/manifest.webmanifest', async (req, res, next) => {
    let d = null;
    try { d = await dados(); } catch (e) { /* idem */ }
    if (!d) return next();
    const tipo = d.imagem.tipo;
    res.set('Cache-Control', 'no-cache').type('application/manifest+json').send(JSON.stringify({
      name: d.e.nomeComercial, short_name: d.e.nomeComercial.slice(0, 24), description: 'Sistema de gestão da ' + d.e.nomeComercial, lang: 'pt-BR',
      start_url: '/painel-gutto.html', scope: '/', display: 'standalone', background_color: '#FFF8F0', theme_color: '#E8664A',
      icons: [{ src: '/icone-192.png', sizes: tipo === 'image/svg+xml' ? 'any' : '192x192', type: tipo }, { src: '/icone-512.png', sizes: tipo === 'image/svg+xml' ? 'any' : '512x512', type: tipo }],
    }));
  });
}

module.exports = { MAX_BYTES, lerImagem, inicial, desenhoInicial, registrarLogo };
