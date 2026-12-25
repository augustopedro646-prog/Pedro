// ASSISTENTE DE PRIMEIRO USO (produto comercial, trazido do Jabá em 03/12/2026). Numa instalação VAZIA, cria a loja, as grades
// de tamanho e o administrador com PIN próprio. Regras de segurança (valem sempre):
//   1) só numa instalação vazia: nenhum usuário e nenhuma venda. Depois de configurado, nunca mais.
//   2) só no PRÓPRIO COMPUTADOR (127.0.0.1) e sem passar por túnel/proxy: pela internet ou pela rede da loja é recusado.
//   GET  /api/primeiro-uso  → { necessario }
//   POST /api/primeiro-uso  → { loja:{nome, segmento}, grades:[ids], admin:{nome, pin}, logo?:base64 }
// Tudo numa transação com trava: dois cliques ao mesmo tempo nunca criam duas instalações.
// A Gutto nunca passa por aqui (já tem usuários).
const crypto = require('crypto');
const { hashPin } = require('./auth');
const { lerImagem, MAX_BYTES } = require('./logo');

const GRADES = {
  bebe: { nome: 'Bebê', tamanhos: ['RN', 'P', 'M', 'G'] },
  infantil: { nome: 'Infantil', tamanhos: ['1', '2', '3', '4', '6', '8', '10'] },
  juvenil: { nome: 'Juvenil', tamanhos: ['12', '14', '16'] },
  adulto: { nome: 'Adulto', tamanhos: ['PP', 'P', 'M', 'G', 'GG'] },
  plus: { nome: 'Plus size', tamanhos: ['G1', 'G2', 'G3', 'G4'] },
  numeracao: { nome: 'Numeração', tamanhos: ['34', '36', '38', '40', '42', '44', '46', '48'] },
  calcados: { nome: 'Calçados', tamanhos: ['33', '34', '35', '36', '37', '38', '39', '40', '41', '42', '43', '44'] },
  unico: { nome: 'Tamanho único', tamanhos: ['U'] },
};

class ErroUso extends Error {}

function texto(v, max, rotulo, obrigatorio = true) {
  const t = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) { if (obrigatorio) throw new ErroUso(`Preencha ${rotulo}.`); return ''; }
  if (t.length > max) throw new ErroUso(`${rotulo[0].toUpperCase() + rotulo.slice(1)} passa de ${max} letras.`);
  if (/[<>"&]/.test(t)) throw new ErroUso(`Não use aspas, & nem os sinais < e > em ${rotulo}.`);
  return t;
}
function pinForte(v) {
  const p = String(v == null ? '' : v);
  if (!/^\d{4}$/.test(p)) throw new ErroUso('O PIN precisa ter exatamente 4 números.');
  if (/^(\d)\1{3}$/.test(p) || '0123456789'.includes(p) || '9876543210'.includes(p) || /^(\d\d)\1$/.test(p)) {
    throw new ErroUso('Escolha um PIN menos óbvio (nada de 1111, 1234, 4321 ou 1212).');
  }
  return p;
}

/** valida o formulário e devolve o plano do que será criado. Puro: não toca no banco. */
function planejar(corpo) {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) throw new ErroUso('Formulário vazio.');
  const l = corpo.loja || {};
  const nome = texto(l.nome, 60, 'o nome da loja');
  const segmento = texto(l.segmento, 40, 'o ramo da loja', false) || 'Moda';
  const grades = [...new Set(Array.isArray(corpo.grades) ? corpo.grades : [])];
  if (grades.some((g) => !GRADES[g])) throw new ErroUso('Grade de tamanho desconhecida.');
  if (!grades.length) throw new ErroUso('Escolha pelo menos uma grade de tamanhos (dá pra mudar depois).');
  const admin = { nome: texto(corpo.admin && corpo.admin.nome, 40, 'o seu nome'), pin: pinForte(corpo.admin && corpo.admin.pin) };
  let logo = null;
  if (corpo.logo) {
    if (!lerImagem(corpo.logo)) throw new ErroUso(`O logotipo precisa ser uma imagem PNG ou JPG de até ${MAX_BYTES / 1024} KB.`);
    logo = corpo.logo;
  }
  return { nome, segmento, grades, admin, logo };
}

/** instalação vazia? (sem usuários e sem vendas) */
async function necessario(db) {
  const { rows } = await db.query(
    `SELECT (SELECT count(*)::int FROM (SELECT 1 FROM usuarios LIMIT 1) u) AS usuarios,
            (SELECT count(*)::int FROM (SELECT 1 FROM vendas LIMIT 1) v) AS vendas`);
  return rows[0].usuarios === 0 && rows[0].vendas === 0;
}

const novoId = () => Date.now().toString(36) + crypto.randomBytes(5).toString('hex');

async function configurar(pool, corpo) {
  const plano = planejar(corpo);
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT pg_advisory_xact_lock(hashtext('primeiro-uso'))");
    if (!(await necessario(c))) throw Object.assign(new ErroUso('Este sistema já está configurado.'), { status: 409 });
    // o painel e o site usam a loja 1
    await c.query('INSERT INTO lojas (id, nome) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET nome = EXCLUDED.nome', [plano.nome]);
    await c.query("SELECT setval(pg_get_serial_sequence('lojas', 'id'), (SELECT max(id) FROM lojas))");
    // valores iniciais neutros (a Gutto tem os dela): nada de cashback ou crediário ligado sem o dono decidir
    await c.query('UPDATE lojas SET cashback_pct = 0, desconto_livre_pct = 10, crediario_limite_padrao = 0, cupom_rodape = NULL WHERE id = 1');
    for (const g of plano.grades) {
      const { rows } = await c.query('SELECT 1 FROM grades_tamanho WHERE loja_id = 1 AND lower(nome) = lower($1)', [GRADES[g].nome]);
      if (!rows.length) await c.query('INSERT INTO grades_tamanho (id, loja_id, nome, tamanhos) VALUES ($1, 1, $2, $3)', [novoId(), GRADES[g].nome, GRADES[g].tamanhos]);
    }
    await c.query("INSERT INTO usuarios (id, loja_id, nome, papel, pin_hash) VALUES ($1, 1, $2, 'administrador', $3)", [novoId(), plano.admin.nome, hashPin(plano.admin.pin)]);
    const grava = (chave, valor) => c.query(`INSERT INTO instalacao (chave, valor, atualizado_em) VALUES ($1, $2, now())
      ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor, atualizado_em = now()`, [chave, JSON.stringify(valor)]);
    await grava('empresa', { instalacaoPropria: true, nomeComercial: plano.nome, marca: plano.nome, segmento: plano.segmento });
    // o período de teste começa aqui; o número da instalação é o que o suporte usa pra gerar a licença
    await grava('licenca', { instalacao: crypto.randomBytes(5).toString('hex'), instaladoEm: Date.now(), vistoEm: Date.now(), codigo: '' });
    if (plano.logo) await grava('logo', { base64: plano.logo });
    await c.query('COMMIT');
    return { ok: true, loja: plano.nome, grades: plano.grades.map((g) => GRADES[g].nome) };
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** a requisição foi feita no próprio computador, direto (sem túnel nem proxy)? */
function doProprioComputador(req) {
  const a = (req.socket && req.socket.remoteAddress) || '';
  if (!(a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1')) return false;
  const h = req.headers || {};
  if (h['cf-connecting-ip'] || h['x-forwarded-for'] || h['x-real-ip'] || h.forwarded) return false;
  // o endereço digitado também tem que ser o do próprio computador (barra túnel que não mande esses cabeçalhos)
  const host = String(h.host || '').replace(/:\d+$/, '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

function registrarPrimeiroUso(app, { pool, empresa, json }) {
  const soLocal = (req, res, next) => (doProprioComputador(req) ? next()
    : res.status(403).json({ erro: 'A configuração inicial só pode ser feita no próprio computador onde o sistema foi instalado.' }));
  app.get('/api/primeiro-uso', soLocal, async (req, res) => {
    try { res.set('Cache-Control', 'no-store'); res.json({ necessario: await necessario(pool), grades: Object.entries(GRADES).map(([id, g]) => ({ id, ...g })) }); }
    catch (e) { console.error('primeiro-uso', e.message); res.status(500).json({ erro: 'Não consegui verificar a instalação.' }); }
  });
  app.post('/api/primeiro-uso', soLocal, json, async (req, res) => {
    // exige JSON: um formulário de outro site aberto no mesmo computador não consegue mandar esse tipo sem permissão
    if (!/^application\/json/i.test(String(req.headers['content-type'] || ''))) return res.status(415).json({ erro: 'Formato inválido.' });
    try {
      const r = await configurar(pool, req.body);
      if (empresa) empresa.limparCache();
      res.status(201).json(r);
    } catch (e) {
      if (e instanceof ErroUso) return res.status(e.status || 400).json({ erro: e.message });
      console.error('primeiro-uso', e);
      res.status(500).json({ erro: 'Falha ao configurar. Nada foi gravado; tente de novo.' });
    }
  });
}

module.exports = { ErroUso, GRADES, planejar, pinForte, necessario, configurar, doProprioComputador, registrarPrimeiroUso };
