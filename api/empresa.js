// CADASTRO DA EMPRESA (produto comercial, trazido do Jabá em 03/12/2026).
// O que é "da Loja Gutto" (nome nas telas, ramo, site) sai do código e vira cadastro, pra o mesmo sistema servir a outra loja.
// Sem cadastro vale o PADRÃO abaixo, que é exatamente o que a Gutto usa hoje: ligar isto NÃO muda nada na Gutto.
// Guardado na tabela instalacao (chave 'empresa'): vale pra instalação inteira.
//   GET /api/empresa  (público: só nomes e endereços públicos)
//   PUT /api/empresa  (administrador; campo vazio volta ao padrão)
const PADRAO = Object.freeze({
  marca: 'Gutto',                 // nome curto (a letra do ícone sai daqui)
  nomeComercial: 'Loja Gutto',    // nome completo: telas, cupom, mensagens pros clientes
  segmento: 'Moda infantil',      // ramo, usado no texto do site
  dominio: '',                    // site público (ex.: lojagutto.com.br), opcional
});
const CHAVES = Object.keys(PADRAO);
const DOMINIO = /^(?=.{4,100}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i;
const LIMITE = { marca: 40, nomeComercial: 60, segmento: 40 };

class ErroEmpresa extends Error {}

// texto simples: sem quebra de linha e sem sinais de HTML (vai parar em telas, impressões e mensagens)
function textoLimpo(v, max) {
  const t = String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  if (t.length > max) throw new ErroEmpresa(`Texto grande demais (máx. ${max} letras).`);
  if (/[<>]/.test(t)) throw new ErroEmpresa('Não use os sinais < e > no nome.');
  return t;
}

/** valida UM campo; devolve o valor limpo ou '' (= voltar ao padrão). */
function validarCampo(chave, v) {
  if (v === null || v === undefined) return '';
  if (typeof v !== 'string') throw new ErroEmpresa(`"${chave}" precisa ser texto.`);
  if (chave === 'dominio') {
    const d = v.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
    if (!d) return '';
    if (!DOMINIO.test(d)) throw new ErroEmpresa('Domínio inválido (ex.: minhaloja.com.br).');
    return d;
  }
  return textoLimpo(v, LIMITE[chave]);
}

/** de onde partem os campos não informados. Instalação feita pelo primeiro uso (instalacaoPropria) NUNCA herda o nome da Gutto. */
function baseDe(guardado) {
  if (!guardado || typeof guardado !== 'object' || guardado.instalacaoPropria !== true) return { ...PADRAO };
  let nome = '';
  try { nome = validarCampo('nomeComercial', guardado.nomeComercial); } catch (e) { /* inválido guardado */ }
  nome = nome || 'Minha Loja';
  return { marca: nome, nomeComercial: nome, segmento: 'Moda', dominio: '' };
}

/** o guardado (só campos conhecidos e válidos) por cima do padrão. Lixo guardado nunca derruba o sistema. */
function mesclar(guardado) {
  const r = baseDe(guardado);
  if (guardado && typeof guardado === 'object' && !Array.isArray(guardado)) {
    for (const k of CHAVES) {
      try { const v = validarCampo(k, guardado[k]); if (v) r[k] = v; } catch (e) { /* fica o padrão */ }
    }
  }
  r.instalacaoPropria = !!(guardado && guardado.instalacaoPropria === true);
  return r;
}

/** corpo do PUT → o que deve ficar guardado */
function aplicarMudancas(guardadoAtual, corpo) {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) throw new ErroEmpresa('Envie os campos a mudar.');
  const desconhecidos = Object.keys(corpo).filter((k) => !CHAVES.includes(k));
  if (desconhecidos.length) throw new ErroEmpresa('Campo desconhecido: ' + desconhecidos.join(', '));
  const novo = {};
  if (guardadoAtual && guardadoAtual.instalacaoPropria === true) novo.instalacaoPropria = true; // salvar pela tela não perde a marca
  for (const k of CHAVES) {
    const base = guardadoAtual && typeof guardadoAtual[k] === 'string' ? guardadoAtual[k] : '';
    const v = k in corpo ? validarCampo(k, corpo[k]) : base;
    if (v) novo[k] = v;
  }
  return novo;
}

async function lerChave(db, chave) {
  const { rows } = await db.query('SELECT valor FROM instalacao WHERE chave = $1', [chave]);
  return rows.length ? rows[0].valor : null;
}
async function gravarChave(db, chave, valor) {
  await db.query(`INSERT INTO instalacao (chave, valor, atualizado_em) VALUES ($1, $2, now())
    ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor, atualizado_em = now()`, [chave, JSON.stringify(valor)]);
}

function criar({ pool, relogio = Date.now }) {
  let cache = null;
  async function atual() {
    if (cache && relogio() - cache.em < 5000) return cache.valor;
    let guardado, temLogo = false;
    try {
      const { rows } = await pool.query("SELECT chave, CASE WHEN chave = 'empresa' THEN valor END AS valor FROM instalacao WHERE chave IN ('empresa', 'logo')");
      guardado = (rows.find((r) => r.chave === 'empresa') || {}).valor || null;
      temLogo = rows.some((r) => r.chave === 'logo');
    } catch (e) {
      if (cache) return cache.valor;           // banco falhou: último valor conhecido
      return mesclar(null);                    // sem nada conhecido, o padrão: o sistema nunca fica sem nome
    }
    // instalação de cliente ainda sem primeiro uso: nome neutro, nunca o da Gutto (o navegador guardaria)
    if (!guardado && process.env.INSTALACAO_VAZIA === '1') guardado = { instalacaoPropria: true };
    const valor = { ...mesclar(guardado), temLogo: temLogo && !!(guardado && guardado.instalacaoPropria === true) };
    cache = { em: relogio(), valor };
    return valor;
  }
  return { atual, limparCache: () => { cache = null; } };
}

/** liga as rotas. `admin` é o middleware de administrador do server.js (que precisa de :lojaId). */
function registrarEmpresa(app, { pool, admin, rota, empresa = criar({ pool }) }) {
  app.get('/api/empresa', rota(async (req, res) => {
    res.set('Cache-Control', 'no-cache');
    const e = await empresa.atual();
    res.json({ ...e, robo: !e.instalacaoPropria || process.env.ROBO_WHATSAPP === '1' });
  }));
  app.put('/api/lojas/:lojaId/empresa', admin, rota(async (req, res) => {
    let novo;
    try { novo = aplicarMudancas(await lerChave(pool, 'empresa'), req.body); } catch (e) {
      if (e instanceof ErroEmpresa) return res.status(400).json({ erro: e.message });
      throw e;
    }
    await gravarChave(pool, 'empresa', novo);
    empresa.limparCache();
    res.json(await empresa.atual());
  }));
  return empresa;
}

module.exports = { PADRAO, CHAVES, ErroEmpresa, validarCampo, mesclar, aplicarMudancas, criar, registrarEmpresa, lerChave, gravarChave };
