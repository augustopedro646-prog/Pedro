// Diagnóstico de saúde do sistema (mesmo mecanismo do PDV Jabá, adaptado —
// lá cobre impressora/mesas/licença, aqui só o que faz sentido pra um
// sistema de gestão rodando sem supervisão numa máquina). Só LÊ. Diz em
// português o que está bem e o que precisa de atenção, e gera um relatório
// de texto pra mandar ao suporte sem senha, PIN, chave, telefone, CPF ou
// e-mail de ninguém.
//   GET /api/diagnostico             (admin) lista de conferências
//   GET /api/diagnostico/relatorio   (admin) arquivo de texto pra enviar
const fs = require('fs');
const os = require('os');
const path = require('path');

const GB = 1024 ** 3;
// Mesma pasta que scripts/backup.ps1 usa (fora do projeto de propósito,
// pra sobreviver a um git pull/reclone) e o mesmo status.txt que ele escreve.
const PASTA_BACKUPS_PADRAO = 'C:\\Projeto pedro sistema site\\backups-atpn';

// Apaga de um texto tudo que não pode sair da máquina.
function limpar(texto) {
  return String(texto == null ? '' : texto)
    .replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+@/gi, '$1***@')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer ***')
    .replace(/(["']?(?:pin|senha|password|secret|token|codigo|código|chave|authorization|cpf|cnpj|telefone|whatsapp)["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}]+)/gi, '$1***')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '***email***')
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '***doc***')
    .replace(/(?<![\w.])\+?\d{2}[\s-]?\(?\d{2}\)?[\s-]?9?\d{4}[\s-]?\d{4}(?![\w.])/g, '***telefone***')
    .replace(/\b[A-Fa-f0-9]{24,}\b/g, '***')
    .replace(/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b/g, '***');
}

function ultimasLinhas(arquivo, bytes = 40000) {
  try {
    const t = fs.statSync(arquivo).size;
    const ini = Math.max(0, t - bytes);
    const fd = fs.openSync(arquivo, 'r');
    const b = Buffer.alloc(t - ini);
    fs.readSync(fd, b, 0, b.length, ini);
    fs.closeSync(fd);
    return { linhas: b.toString('utf8').split(/\r?\n/).filter(Boolean), mexido: fs.statSync(arquivo).mtimeMs };
  } catch {
    return null;
  }
}

// `raiz` = pasta do projeto (a que tem server/ e package.json).
async function conferir({ pool, raiz, pastaBackups = PASTA_BACKUPS_PADRAO, agora = Date.now() }) {
  const itens = [];
  const por = (item, ok, texto) => itens.push({ item, ok, texto });

  try {
    const r = await pool.query('SELECT pg_database_size(current_database())::bigint AS t');
    por('Banco de dados', 'bem', `respondendo (${Math.max(1, Math.round(Number(r.rows[0].t) / 1048576))} MB de dados)`);
  } catch {
    por('Banco de dados', 'problema', 'não está respondendo');
  }

  try {
    const d = fs.statfsSync(raiz);
    const livre = d.bavail * d.bsize;
    por('Espaço em disco', livre < 1 * GB ? 'problema' : livre < 5 * GB ? 'atencao' : 'bem', `${(livre / GB).toFixed(1)} GB livres`);
  } catch {
    por('Espaço em disco', 'atencao', 'não consegui medir');
  }

  // scripts/backup.ps1 já valida o próprio dump (pg_restore -l) e grava um
  // status.txt — aqui só lê esse resultado e a data do último arquivo.
  try {
    const statusTxt = fs.readFileSync(path.join(pastaBackups, 'status.txt'), 'utf8').trim();
    const dumps = fs.readdirSync(pastaBackups)
      .filter((f) => /^atpn_gestao_.*\.dump$/.test(f))
      .map((f) => fs.statSync(path.join(pastaBackups, f)))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    const h = dumps.length ? Math.max(0, (agora - dumps[0].mtimeMs) / 3600000) : Infinity;
    const quando = h < 1 ? 'há menos de 1 hora' : h < 48 ? `há ${Math.round(h)} horas` : 'há mais de 2 dias';
    if (statusTxt.startsWith('ERRO')) por('Cópia de segurança', 'problema', `a última tentativa falhou: ${statusTxt.replace(/^ERRO\s*/, '')}`);
    else if (!dumps.length) por('Cópia de segurança', 'problema', 'nenhuma cópia encontrada ainda');
    else por('Cópia de segurança', h > 3 ? 'problema' : 'bem', `última ${quando} (${dumps.length} guardada(s), só local — lembre de copiar pra fora deste computador de vez em quando)`);
  } catch {
    por('Cópia de segurança', 'atencao', `não encontrei a pasta de backups (${pastaBackups}) — confira se a tarefa agendada ATPNBackup está ativa`);
  }

  const erros = [];
  for (const f of ['service-err.log', 'service-out.log']) {
    const u = ultimasLinhas(path.join(raiz, f));
    if (u && agora - u.mexido < 86400000) erros.push(...u.linhas.filter((l) => /\b(error|erro|falha|exception|unhandled|ECONN)\b/i.test(l)));
  }
  por('Registro de erros', erros.length > 20 ? 'atencao' : 'bem', erros.length ? `${erros.length} linha(s) de erro no registro recente (últimas 24h)` : 'sem erros no registro recente (ou sem arquivo de log pra conferir)');

  const mem = os.freemem() / GB;
  por('Memória', mem < 0.4 ? 'atencao' : 'bem', `${mem.toFixed(1)} GB livres de ${(os.totalmem() / GB).toFixed(1)} GB`);

  return { itens, errosRecentes: erros.slice(-40).map((l) => limpar(l).slice(0, 300)) };
}

function relatorio(d, { agora = Date.now() } = {}) {
  const marca = { bem: 'OK      ', atencao: 'ATENÇÃO ', problema: 'PROBLEMA' };
  return limpar([
    `RELATÓRIO PARA O SUPORTE — ${new Date(agora).toLocaleString('pt-BR', { timeZone: 'America/Fortaleza' })}`,
    `Node ${process.version}`,
    'Este arquivo não leva senha, chave, nome de sócio, telefone nem documento.', '',
    ...d.itens.map((i) => `${marca[i.ok]} ${i.item}: ${i.texto}`), '',
    'Linhas de erro recentes:', ...(d.errosRecentes.length ? d.errosRecentes : ['(nenhuma)']),
  ].join('\r\n'));
}

const raizPadrao = () => path.join(__dirname, '..');

function registrarDiagnostico(app, { pool, exigirAuth, exigirPapel, raiz = raizPadrao(), pastaBackups } = {}) {
  const admin = [exigirAuth, exigirPapel()];
  app.get('/api/diagnostico', ...admin, async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      res.json({ itens: (await conferir({ pool, raiz, pastaBackups })).itens });
    } catch (err) {
      console.error('diagnóstico', err.message);
      res.status(500).json({ erro: 'Não consegui fazer o diagnóstico.' });
    }
  });
  app.get('/api/diagnostico/relatorio', ...admin, async (req, res) => {
    try {
      const d = await conferir({ pool, raiz, pastaBackups });
      res.set({ 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="relatorio-suporte.txt"' })
        .send(relatorio(d));
    } catch (err) {
      console.error('diagnóstico', err.message);
      res.status(500).json({ erro: 'Não consegui gerar o relatório.' });
    }
  });
}

module.exports = { limpar, conferir, relatorio, registrarDiagnostico };
