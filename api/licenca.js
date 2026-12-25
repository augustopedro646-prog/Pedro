// LICENÇA E MENSALIDADE (produto comercial, trazido do Jabá em 03/12/2026). Só vale em INSTALAÇÃO NOVA DE CLIENTE (feita pelo primeiro
// uso) e só quando o pacote leva a chave pública (instalador/licenca-publica.pem → api/licenca-publica.pem). Na Gutto nada disso existe.
// A licença é um código assinado (Ed25519) que o dono do produto gera; o cliente cola no sistema. Funciona sem internet: a data de
// validade está dentro do código. O mesmo par de chaves do Jabá serve aqui (mesmo dono; a licença é presa ao número da instalação).
// REGRAS QUE NÃO MUDAM:
//   - vender NUNCA é bloqueado (vendas, trocas, caixa aberto, impressão, pedidos do site, crediário, clientes);
//   - o máximo é não ABRIR UM CAIXA NOVO e não alterar cadastros (produtos, equipe, configurações);
//   - as mudanças de fase valem a partir das 6h (nunca no meio do expediente);
//   - ler/exportar os dados sempre pode;
//   - se a própria verificação falhar (erro do sistema), nada é bloqueado.
const crypto = require('crypto');

const FUSO = process.env.TZ_LOJA || 'America/Fortaleza';
const PADRAO_REGRAS = Object.freeze({ testeDias: 14, lembreteAntes: 3, aviso: 7, avisoTodos: 15, restrito: 30 });
const ORDEM = ['ok', 'lembrete', 'aviso', 'avisoTodos', 'restrito', 'semCaixaNovo'];
// alterações de cadastro pausadas na fase "restrito" (métodos que gravam)
const CADASTRO = /^\/api\/lojas\/\d+\/(produtos|variacoes|grades-tamanho|promocoes|equipe|config|fotos|empresa)(\/|$)/;

class ErroLicenca extends Error {}
const b64u = (b) => Buffer.from(b).toString('base64url');
const DATA = /^\d{4}-\d{2}-\d{2}$/;

function regrasValidas(r) {
  const saida = { ...PADRAO_REGRAS };
  if (r && typeof r === 'object') for (const k of Object.keys(PADRAO_REGRAS)) if (Number.isInteger(r[k]) && r[k] >= 0 && r[k] <= 365) saida[k] = r[k];
  if (!(saida.aviso <= saida.avisoTodos && saida.avisoTodos <= saida.restrito)) return { ...PADRAO_REGRAS };
  return saida;
}

/** gera o código da licença. Só o dono do produto, que tem a chave privada, consegue. (Mesmo formato do Jabá.) */
function assinar(dados, chavePrivada) {
  const corpo = { v: 1, instalacao: String(dados.instalacao || ''), cliente: String(dados.cliente || '').slice(0, 80), plano: String(dados.plano || '').slice(0, 40), validaAte: String(dados.validaAte || ''), ...(dados.regras ? { regras: dados.regras } : {}) };
  if (!corpo.instalacao || !DATA.test(corpo.validaAte)) throw new ErroLicenca('Informe a instalação e a validade (AAAA-MM-DD).');
  const p = b64u(JSON.stringify(corpo));
  return `PDV1.${p}.${b64u(crypto.sign(null, Buffer.from('PDV1.' + p), chavePrivada))}`;
}

/** confere a assinatura e devolve os dados, ou lança ErroLicenca */
function verificar(codigo, chavePublica) {
  const limpo = String(codigo || '').replace(/\s+/g, '');
  const m = /^PDV1\.([A-Za-z0-9_-]{10,2000})\.([A-Za-z0-9_-]{80,100})$/.exec(limpo);
  if (!m) throw new ErroLicenca('Este código de licença não está completo. Copie e cole o código inteiro.');
  let certo = false;
  try { certo = crypto.verify(null, Buffer.from('PDV1.' + m[1]), chavePublica, Buffer.from(m[2], 'base64url')); } catch (e) { certo = false; }
  if (!certo) throw new ErroLicenca('Código de licença inválido.');
  let d;
  try { d = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')); } catch (e) { throw new ErroLicenca('Código de licença inválido.'); }
  if (!d || d.v !== 1 || !DATA.test(d.validaAte) || typeof d.instalacao !== 'string') throw new ErroLicenca('Código de licença inválido.');
  return d;
}

// dia "da loja": antes das 6h ainda conta como o dia anterior
const diaDe = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms - 6 * 3600000));
const diasEntre = (de, ate) => Math.round((Date.parse(ate + 'T12:00:00Z') - Date.parse(de + 'T12:00:00Z')) / 86400000);
const somaDias = (dia, n) => new Date(Date.parse(dia + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);

/** em que fase está. Puro. `vistoMax` = maior horário já visto (voltar o relógio do PC não ganha prazo). */
function avaliar({ licenca = null, instaladoEm, agora, vistoMax = 0 }) {
  const regras = regrasValidas(licenca && licenca.regras);
  const teste = !licenca;
  const validaAte = licenca ? licenca.validaAte : somaDias(diaDe(instaladoEm), regras.testeDias);
  const atraso = diasEntre(validaAte, diaDe(Math.max(agora, vistoMax || 0)));
  let fase = 'ok';
  if (atraso <= 0) { if (-atraso <= regras.lembreteAntes) fase = 'lembrete'; }
  else if (atraso <= regras.aviso) fase = 'aviso';
  else if (atraso <= regras.avisoTodos) fase = 'avisoTodos';
  else if (atraso <= regras.restrito) fase = 'restrito';
  else fase = 'semCaixaNovo';
  return { fase, atraso, validaAte, teste, regras };
}

const bloqueiaCadastro = (fase) => ORDEM.indexOf(fase) >= ORDEM.indexOf('restrito');
const bloqueiaCaixaNovo = (fase) => fase === 'semCaixaNovo';
const dataBr = (d) => d.split('-').reverse().join('/');

function mensagem(a) {
  const que = a.teste ? 'O período de teste' : 'A mensalidade';
  if (a.fase === 'ok') return '';
  if (a.fase === 'lembrete') return a.teste ? `O período de teste termina em ${dataBr(a.validaAte)}.` : `A licença vence em ${dataBr(a.validaAte)}.`;
  const base = a.teste ? `O período de teste terminou em ${dataBr(a.validaAte)}.` : `A mensalidade venceu em ${dataBr(a.validaAte)}.`;
  if (a.fase === 'aviso' || a.fase === 'avisoTodos') return `${base} Regularize para evitar restrições.`;
  if (a.fase === 'restrito') return `${base} Alterações de produtos, equipe e configurações estão pausadas. As vendas continuam normais.`;
  return `${que} está há ${a.atraso} dias em atraso. Não é possível abrir um caixa novo nem alterar produtos, equipe e configurações; o caixa que já está aberto continua vendendo normalmente. Fale com o suporte.`;
}

function criar({ pool, chavePublica, relogio = Date.now }) {
  let cache = null;
  /** null = licença não se aplica (Gutto, instalação sem chave pública, ou erro) */
  async function situacao() {
    if (!chavePublica) return null;
    if (cache && relogio() - cache.em < 30000) return cache.valor;
    const { rows } = await pool.query("SELECT chave, valor FROM instalacao WHERE chave IN ('empresa', 'licenca')");
    const v = Object.fromEntries(rows.map((r) => [r.chave, r.valor]));
    if (!v.empresa || v.empresa.instalacaoPropria !== true) { cache = { em: relogio(), valor: null }; return null; }
    const agora = relogio();
    let g = v.licenca;
    if (!g || !g.instalacao || !g.instaladoEm) {
      g = { instalacao: crypto.randomBytes(5).toString('hex'), instaladoEm: agora, vistoEm: agora, codigo: '' };
      await pool.query("INSERT INTO instalacao (chave, valor) VALUES ('licenca', $1) ON CONFLICT (chave) DO NOTHING", [JSON.stringify(g)]);
      g = (await pool.query("SELECT valor FROM instalacao WHERE chave = 'licenca'")).rows[0].valor;
    } else if (agora - (g.vistoEm || 0) > 3600000) {
      g = { ...g, vistoEm: agora };
      await pool.query("UPDATE instalacao SET valor = jsonb_set(valor, '{vistoEm}', to_jsonb($1::bigint)) WHERE chave = 'licenca'", [agora]);
    }
    let licenca = null;
    if (g.codigo) { try { const d = verificar(g.codigo, chavePublica); if (d.instalacao === g.instalacao || d.instalacao === '*') licenca = d; } catch (e) { licenca = null; } }
    const valor = { ...avaliar({ licenca, instaladoEm: g.instaladoEm, agora, vistoMax: g.vistoEm }), instalacao: g.instalacao, plano: licenca ? licenca.plano : '', cliente: licenca ? licenca.cliente : '' };
    cache = { em: relogio(), valor };
    return valor;
  }
  async function ativar(codigo) {
    cache = null;
    const s = await situacao();
    if (!s) throw new ErroLicenca('Esta instalação não usa licença.');
    const d = verificar(codigo, chavePublica);
    if (d.instalacao !== s.instalacao && d.instalacao !== '*') throw new ErroLicenca(`Este código é de outra instalação. O número desta é ${s.instalacao}.`);
    if (!s.teste && d.validaAte < s.validaAte) throw new ErroLicenca(`Este código vale menos que o atual (que vai até ${dataBr(s.validaAte)}).`);
    await pool.query("UPDATE instalacao SET valor = jsonb_set(valor, '{codigo}', to_jsonb($1::text)), atualizado_em = now() WHERE chave = 'licenca'", [String(codigo).replace(/\s+/g, '')]);
    cache = null;
    return situacao();
  }
  return { situacao, ativar, limparCache: () => { cache = null; } };
}

/** a chave pública vai no pacote (api/licenca-publica.pem). Sem ela, a licença simplesmente não existe. */
function lerChavePublica(arquivo = process.env.LICENCA_PUBLICA || require('path').join(__dirname, 'licenca-publica.pem')) {
  try { return crypto.createPublicKey(require('fs').readFileSync(arquivo, 'utf8')); } catch (e) { return null; }
}

/** registra o freio e as rotas. TEM que vir ANTES das rotas do sistema no server.js. `admin` precisa de :lojaId na rota. */
function registrarLicenca(app, { pool, admin, json, chavePublica = lerChavePublica(), relogio }) {
  const lic = criar({ pool, chavePublica, relogio });
  app.use(async (req, res, next) => {
    if (!chavePublica || req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    const cadastro = CADASTRO.test(req.path), caixaNovo = /^\/api\/lojas\/\d+\/caixa\/abrir$/.test(req.path);
    if (!cadastro && !caixaNovo) return next();
    let s = null;
    try { s = await lic.situacao(); } catch (e) { console.error('licença (não bloqueia):', e.message); }
    if (s && (cadastro ? bloqueiaCadastro(s.fase) : bloqueiaCaixaNovo(s.fase))) return res.status(402).json({ erro: mensagem(s), codigo: 'licenca' });
    next();
  });
  app.get('/api/licenca', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const s = await lic.situacao();
      if (!s) return res.json({ ativo: false });
      res.json({ ativo: true, fase: s.fase, mensagem: mensagem(s), paraTodos: ORDEM.indexOf(s.fase) >= ORDEM.indexOf('avisoTodos') });
    } catch (e) { console.error('licença', e.message); res.json({ ativo: false }); }
  });
  app.get('/api/lojas/:lojaId/licenca', admin, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const s = await lic.situacao().catch(() => null);
    res.json(s ? { ativo: true, instalacao: s.instalacao, fase: s.fase, validaAte: s.validaAte, teste: s.teste, plano: s.plano, mensagem: mensagem(s) } : { ativo: false });
  });
  app.post('/api/lojas/:lojaId/licenca', json, admin, async (req, res) => {
    try {
      const s = await lic.ativar(req.body && req.body.codigo);
      res.json({ ok: true, validaAte: s.validaAte, plano: s.plano, fase: s.fase });
    } catch (e) {
      if (e instanceof ErroLicenca) return res.status(400).json({ erro: e.message });
      console.error('licença', e.message); res.status(500).json({ erro: 'Não consegui ativar agora.' });
    }
  });
  return lic;
}

module.exports = { PADRAO_REGRAS, ORDEM, CADASTRO, ErroLicenca, regrasValidas, assinar, verificar, avaliar, mensagem, bloqueiaCadastro, bloqueiaCaixaNovo, criar, lerChavePublica, registrarLicenca };
