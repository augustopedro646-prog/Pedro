// DIAGNÓSTICO PARA O CLIENTE (produto comercial, trazido do Jabá em 03/12/2026). Só LÊ. Diz em português o que está bem e o que
// precisa de atenção, e gera um relatório de texto pra mandar ao suporte SEM senhas, PINs, chaves, telefones, e-mails ou documentos.
// Não existe acesso remoto: o suporte só vê o que o cliente decidir enviar.
//   GET /api/lojas/:id/diagnostico             (administrador) lista de conferências
//   GET /api/lojas/:id/diagnostico/relatorio   (administrador) arquivo de texto pra enviar
const fs = require('fs');
const os = require('os');
const path = require('path');

const GB = 1024 ** 3;

/** apaga de um texto tudo que não pode sair do computador do cliente */
function limpar(texto) {
  return String(texto == null ? '' : texto)
    .replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+@/gi, '$1***@')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer ***')
    .replace(/\b(sk|pk)[-_][A-Za-z0-9_-]{8,}/g, '***chave***')
    .replace(/\bPDV1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '***licença***')
    .replace(/(["']?(?:pin|senha|password|secret|token|codigo|código|chave|authorization|cpf|cnpj|telefone|whatsapp)["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}]+)/gi, '$1***')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '***email***')
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '***doc***')
    .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, '***doc***')
    .replace(/(?<![\w.])\+?\d{2}[\s-]?\(?\d{2}\)?[\s-]?9?\d{4}[\s-]?\d{4}(?![\w.])/g, '***telefone***')
    .replace(/(?<![\w.])\(?\d{2}\)?[\s-]?9\d{4}[\s-]?\d{4}(?![\w.])/g, '***telefone***')
    .replace(/\b[A-Fa-f0-9]{24,}\b/g, '***')
    .replace(/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b/g, '***');
}

function ultimasLinhas(arquivo, bytes = 40000) {
  try {
    const t = fs.statSync(arquivo).size, ini = Math.max(0, t - bytes);
    const fd = fs.openSync(arquivo, 'r'), b = Buffer.alloc(t - ini);
    fs.readSync(fd, b, 0, b.length, ini); fs.closeSync(fd);
    return { linhas: b.toString('utf8').split(/\r?\n/).filter(Boolean), mexido: fs.statSync(arquivo).mtimeMs };
  } catch (e) { return null; }
}

/** pasta da instalação: C:\SistemaLoja (instalador: ...\app\api) ou C:\LojaGutto (...\api) */
function raizPadrao() {
  const acima = path.join(__dirname, '..');
  return path.basename(acima).toLowerCase() === 'app' ? path.join(acima, '..') : acima;
}
const versaoDe = (raiz) => { try { return JSON.parse(fs.readFileSync(path.join(raiz, 'app', 'versao.json'), 'utf8')).versao; } catch (e) { return ''; } };

/** conferências. Cada item: {item, ok: 'bem'|'atencao'|'problema', texto} */
async function conferir({ pool, raiz = raizPadrao(), licenca = null, impressao = null, fiscal = null, backup = null, agora = Date.now() }) {
  const itens = [];
  const por = (item, ok, texto) => itens.push({ item, ok, texto });
  let temBanco = false;
  try {
    const r = await pool.query('SELECT pg_database_size(current_database())::bigint AS t');
    temBanco = true;
    por('Banco de dados', 'bem', `respondendo (${Math.max(1, Math.round(Number(r.rows[0].t) / 1048576))} MB de dados)`);
  } catch (e) { por('Banco de dados', 'problema', 'não está respondendo'); }

  try {
    const d = fs.statfsSync(raiz); const livre = d.bavail * d.bsize;
    por('Espaço em disco', livre < 1 * GB ? 'problema' : livre < 5 * GB ? 'atencao' : 'bem', `${(livre / GB).toFixed(1)} GB livres`);
  } catch (e) { por('Espaço em disco', 'atencao', 'não consegui medir'); }

  if (backup) {
    try {
      const s = backup.lerStatus(), lista = backup.listarBackups();
      if (!s || !lista.length) por('Cópia de segurança', 'problema', 'nenhuma cópia encontrada ainda (a primeira sai 2 minutos depois de ligar o sistema)');
      else {
        const h = Math.max(0, (agora - Date.parse(s.quando)) / 3600000);
        const quando = h < 1 ? 'há menos de 1 hora' : h < 1.5 ? 'há 1 hora' : h < 48 ? `há ${Math.round(h)} horas` : `há ${Math.round(h / 24)} dias`;
        por('Cópia de segurança', !s.ok || h > 26 ? 'problema' : h > 3 ? 'atencao' : 'bem',
          `${s.ok ? 'última' : 'a última FALHOU'} ${quando} (${lista.length} guardadas).${process.env.BACKUP_COPIA ? ' Há cópia fora do computador.' : ' Configure uma cópia fora deste computador (BACKUP_COPIA).'}`);
      }
    } catch (e) { por('Cópia de segurança', 'atencao', 'não consegui conferir'); }
  }

  if (temBanco) {
    const um = async (sql) => (await pool.query(sql)).rows[0];
    try {
      const c = await um("SELECT count(*)::int AS n FROM caixa_sessoes WHERE NOT fechado AND aberto_em < now() - interval '36 hours'");
      por('Caixa esquecido', c.n ? 'atencao' : 'bem', c.n ? 'há caixa aberto há mais de um dia e meio: feche no Início' : 'nenhum');
    } catch (e) { por('Caixa esquecido', 'atencao', 'não consegui conferir'); }
    if (impressao) {
      try {
        const l = await um('SELECT impressao_config AS c FROM lojas ORDER BY id LIMIT 1');
        const c = (l && l.c) || {};
        if (!c.direta) por('Impressão direta', 'bem', 'desligada (imprime pela janela do Windows)');
        else por('Impressão direta', impressao.disponivel() && (c.cupom || c.etiquetas) ? 'bem' : 'atencao',
          impressao.disponivel() ? `cupom: ${c.cupom || 'não escolhida'} · etiquetas: ${c.etiquetas || 'não escolhida'}` : 'ligada, mas este computador não imprime direto');
      } catch (e) { por('Impressão direta', 'atencao', 'não consegui conferir'); }
    }
    if (fiscal) {
      try {
        const l = await um('SELECT id FROM lojas ORDER BY id LIMIT 1');
        const p = l ? await fiscal.problemasFiscais(l.id) : { configurada: false };
        const rel = fiscal.estadoRelogio ? fiscal.estadoRelogio() : null;
        if (rel && rel.medidoEm && Math.abs(rel.desvioMs) > 60000) por('Relógio do computador', 'atencao', `está ${Math.round(Math.abs(rel.desvioMs) / 1000)} s ${rel.desvioMs > 0 ? 'atrasado' : 'adiantado'} (a nota usa o horário da Focus). Acerte a hora do Windows.`);
        if (p.configurada) por('Nota fiscal (NFC-e)', p.token && p.token.ok === false ? 'problema' : p.total ? 'atencao' : 'bem',
          p.token && p.token.ok === false ? 'a Focus NFe recusou o token de acesso' : p.total ? `${p.total} venda(s) dos últimos 7 dias sem nota` : 'todas as vendas recentes com nota');
      } catch (e) { por('Nota fiscal (NFC-e)', 'atencao', 'não consegui conferir'); }
    }
  }

  if (licenca) {
    try {
      const s = await licenca();
      if (s) por('Licença', ['restrito', 'semCaixaNovo'].includes(s.fase) ? 'problema' : s.fase === 'ok' ? 'bem' : 'atencao', `${s.teste ? 'teste' : 'válida'} até ${s.validaAte.split('-').reverse().join('/')}`);
    } catch (e) { por('Licença', 'atencao', 'não consegui conferir'); }
  }

  const erros = [];
  for (const f of ['sistema-erros.log', 'sistema.log']) {
    const u = ultimasLinhas(path.join(raiz, 'logs', f));
    if (u && agora - u.mexido < 86400000) erros.push(...u.linhas.filter((l) => /\b(error|erro|falha|exception|unhandled|ECONN)\b/i.test(l)));
  }
  por('Registro de erros', erros.length > 20 ? 'atencao' : 'bem', erros.length ? `${erros.length} linha(s) de erro no registro recente` : 'sem erros no registro recente');
  const mem = os.freemem() / GB;
  por('Memória', mem < 0.4 ? 'atencao' : 'bem', `${mem.toFixed(1)} GB livres de ${(os.totalmem() / GB).toFixed(1)} GB`);
  return { itens, errosRecentes: erros.slice(-40).map((l) => limpar(l).slice(0, 300)) };
}

function relatorio(d, { versao = '', agora = Date.now() } = {}) {
  const marca = { bem: 'OK      ', atencao: 'ATENÇÃO ', problema: 'PROBLEMA' };
  return limpar([`RELATÓRIO PARA O SUPORTE — ${new Date(agora).toLocaleString('pt-BR', { timeZone: process.env.TZ_LOJA || 'America/Fortaleza' })}`,
    `Versão: ${versao || 'não informada'} | ${os.type()} ${os.release()} | Node ${process.version}`,
    'Este arquivo não leva senhas, chaves, nomes de clientes, telefones nem documentos.', '',
    ...d.itens.map((i) => `${marca[i.ok]} ${i.item}: ${i.texto}`), '', 'Linhas de erro recentes:', ...(d.errosRecentes.length ? d.errosRecentes : ['(nenhuma)'])].join('\r\n'));
}

function registrarDiagnostico(app, { pool, admin, raiz = raizPadrao(), ...extras }) {
  app.get('/api/lojas/:lojaId/diagnostico', admin, async (req, res) => {
    try { res.set('Cache-Control', 'no-store'); res.json({ versao: versaoDe(raiz), itens: (await conferir({ pool, raiz, ...extras })).itens }); }
    catch (e) { console.error('diagnóstico', e.message); res.status(500).json({ erro: 'Não consegui fazer o diagnóstico.' }); }
  });
  app.get('/api/lojas/:lojaId/diagnostico/relatorio', admin, async (req, res) => {
    try {
      const d = await conferir({ pool, raiz, ...extras });
      res.set({ 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="relatorio-suporte.txt"' }).send('\ufeff' + relatorio(d, { versao: versaoDe(raiz) }));
    } catch (e) { console.error('diagnóstico', e.message); res.status(500).json({ erro: 'Não consegui gerar o relatório.' }); }
  });
}

module.exports = { limpar, conferir, relatorio, versaoDe, raizPadrao, registrarDiagnostico };
