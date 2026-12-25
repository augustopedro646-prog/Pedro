// Notificação no celular (Web Push), trazido do Jabá em 25/12/2026. Sem biblioteca nova: o servidor manda um push VAZIO (só VAPID,
// um JWT ES256 assinado com o crypto do Node) e o service worker do celular (public/sw-gutto.js) busca o texto em
// GET /api/push/avisos?endpoint=... — assim não precisa da criptografia de conteúdo do Web Push.
// "Só logado": cada inscrição guarda até quando vale o login daquele aparelho (12 h). Saiu do painel ou o login venceu → não
// recebe mais nada. Quem foi desativado ou mudou de papel para de receber na hora.
// Avisos da Gutto: pedido novo do site (administrador e caixa) e caixa fechado com o resumo (administrador).
// Precisa de HTTPS: só funciona com o painel aberto pela internet (domínio da loja + PAINEL_REMOTO=1) ou instalado como app.
const crypto = require('crypto');
const { pool } = require('./db');

// serviços de push dos navegadores — o servidor só faz POST pra esses (evita usar a rota pra chamar endereço interno)
const HOSTS_PUSH = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.apple\.com$/, /^android\.googleapis\.com$/];
function endpointValido(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return false;
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && HOSTS_PUSH.some((r) => r.test(u.hostname));
  } catch { return false; }
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');

let _chaves = null; // { privada: KeyObject, publicaB64: string }
function chavesVapid() {
  if (_chaves) return _chaves;
  const d = process.env.VAPID_PRIVATE_D, x = process.env.VAPID_PUBLIC_X, y = process.env.VAPID_PUBLIC_Y;
  if (!d || !x || !y) return null;
  try {
    const privada = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d, x, y }, format: 'jwk' });
    const publicaB64 = b64url(Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]));
    _chaves = { privada, publicaB64 };
  } catch (e) { console.error('[push] chaves VAPID inválidas no .env:', e.message); return null; }
  return _chaves;
}
/** chaves novas pro .env (o setup.js chama uma vez) */
function gerarChavesVapid() {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const j = privateKey.export({ format: 'jwk' });
  return { VAPID_PRIVATE_D: j.d, VAPID_PUBLIC_X: j.x, VAPID_PUBLIC_Y: j.y };
}

// o serviço de push da Apple exige um contato https ou mailto no "sub"
function contato() {
  const site = String(process.env.SITE_URL || '').trim().replace(/\/+$/, '');
  return /^https:\/\//.test(site) ? site : 'mailto:suporte@localhost.invalid';
}
function jwtVapid(endpoint, agoraSeg = Math.floor(Date.now() / 1000)) {
  const ch = chavesVapid();
  const aud = new URL(endpoint).origin;
  const cab = b64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const corpo = b64url(JSON.stringify({ aud, exp: agoraSeg + 3600, sub: contato() }));
  const assinatura = crypto.sign('sha256', Buffer.from(`${cab}.${corpo}`), { key: ch.privada, dsaEncoding: 'ieee-p1363' });
  return `${cab}.${corpo}.${b64url(assinatura)}`;
}

// só quem ainda está ativo na equipe e com o mesmo papel recebe
async function aindaNaEquipe(usuarioId, papel, lojaId) {
  const { rows } = await pool.query('SELECT 1 FROM usuarios WHERE id = $1 AND loja_id = $2 AND ativo AND papel = $3', [usuarioId, lojaId, papel]);
  return rows.length > 0;
}

async function inscrever({ endpoint, lojaId, usuario, expiraEmSeg }) {
  // inscrição nova começa do aviso mais recente: não recebe coisa antiga
  await pool.query(
    `INSERT INTO push_inscricoes (endpoint, loja_id, usuario_id, usuario_nome, papel, valido_ate, ultimo_aviso)
     VALUES ($1, $2, $3, $4, $5, to_timestamp($6), (SELECT COALESCE(MAX(id), 0) FROM push_avisos))
     ON CONFLICT (endpoint) DO UPDATE SET loja_id = $2, usuario_id = $3, usuario_nome = $4, papel = $5,
       valido_ate = to_timestamp($6), atualizado_em = now()`,
    [endpoint, lojaId, usuario.id, usuario.nome || null, usuario.papel, expiraEmSeg]);
}

async function sair(endpoint) {
  await pool.query('DELETE FROM push_inscricoes WHERE endpoint = $1', [endpoint]);
}

async function mandarPush(endpoint) {
  const ch = chavesVapid();
  const r = await fetch(endpoint, {
    method: 'POST', body: '',
    headers: { TTL: '1800', Urgency: 'high', Authorization: `vapid t=${jwtVapid(endpoint)}, k=${ch.publicaB64}` },
    signal: AbortSignal.timeout(10000),
  });
  if (r.status === 404 || r.status === 410) { await sair(endpoint); return 'removida'; }
  if (!r.ok) console.error(`[push] ${new URL(endpoint).hostname} respondeu ${r.status}`);
  return r.ok ? 'ok' : 'erro';
}

/** cria o aviso e acorda os aparelhos de quem está logado com um desses papéis (ou só o usuarioId, se vier) */
async function avisar({ lojaId, papeis, usuarioId = null, titulo, corpo = '', url = '/painel-gutto.html' }) {
  if (!chavesVapid()) return { enviados: 0, semChaves: true };
  await pool.query('INSERT INTO push_avisos (loja_id, papeis, usuario_id, titulo, corpo, url) VALUES ($1, $2, $3, $4, $5, $6)',
    [lojaId, papeis, usuarioId, String(titulo).slice(0, 120), String(corpo || '').slice(0, 300), url]);
  const { rows: candidatos } = await pool.query(
    `SELECT endpoint, usuario_id, papel FROM push_inscricoes WHERE loja_id = $1 AND papel = ANY($2) AND valido_ate > now()
       AND ($3::text IS NULL OR usuario_id = $3)`, [lojaId, papeis, usuarioId]);
  const alvos = [];
  for (const s of candidatos) if (await aindaNaEquipe(s.usuario_id, s.papel, lojaId)) alvos.push(s);
  const res = await Promise.all(alvos.map((a) => mandarPush(a.endpoint).catch((e) => { console.error('[push] falha:', e.message); return 'erro'; })));
  return { enviados: res.filter((x) => x === 'ok').length, aparelhos: alvos.length };
}

// o service worker pergunta "o que era?" — devolve UM aviso novo por push (cada aviso gera exatamente um push por
// aparelho), numa transação com a inscrição travada: dois pushes quase juntos nunca pegam o mesmo aviso.
async function avisosPendentes(endpoint) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const s = await c.query('SELECT * FROM push_inscricoes WHERE endpoint = $1 AND valido_ate > now() FOR UPDATE', [endpoint]);
    if (!s.rowCount) { await c.query('COMMIT'); return []; }
    const sub = s.rows[0];
    const { rows } = await c.query(
      `SELECT id, titulo, corpo, url FROM push_avisos
        WHERE id > $2 AND loja_id = $1 AND $3 = ANY(papeis) AND (usuario_id IS NULL OR usuario_id = $4) AND criado_em > now() - interval '30 minutes'
        ORDER BY id LIMIT 10`, [sub.loja_id, sub.ultimo_aviso, sub.papel, sub.usuario_id]);
    let achado = null, ultimo = null;
    if (rows.length && await aindaNaEquipe(sub.usuario_id, sub.papel, sub.loja_id)) achado = rows[0];
    if (rows.length) ultimo = achado ? achado.id : rows[rows.length - 1].id;
    if (ultimo != null) await c.query('UPDATE push_inscricoes SET ultimo_aviso = $2 WHERE endpoint = $1', [endpoint, ultimo]);
    await c.query('COMMIT');
    return achado ? [{ id: String(achado.id), titulo: achado.titulo, corpo: achado.corpo, url: achado.url }] : [];
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { c.release(); }
}

module.exports = { endpointValido, chavesVapid, gerarChavesVapid, jwtVapid, inscrever, sair, avisar, avisosPendentes };
