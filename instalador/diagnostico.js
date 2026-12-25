// DIAGNÓSTICO QUANDO O SISTEMA NÃO ABRE (produto comercial). Roda de dentro da pasta instalada (C:\SistemaLoja), só LÊ, e salva o
// relatório do suporte (sem senhas, chaves, telefones nem documentos) na própria pasta.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const RAIZ = __dirname;
const API = path.join(RAIZ, 'app', 'api');
const D = require(path.join(API, 'diagnostico.js'));

(async () => {
  const itens = [];
  const por = (item, ok, texto) => itens.push({ item, ok, texto });
  if (process.platform === 'win32') {
    for (const [servico, nome] of [['SistemaLojaBanco', 'Serviço do banco'], ['SistemaLoja', 'Serviço do sistema']]) {
      const r = spawnSync('sc', ['query', servico], { encoding: 'utf8', windowsHide: true });
      const rodando = /\b4\s+RUNNING\b/.test(r.stdout || '');
      por(nome, r.status !== 0 ? 'atencao' : rodando ? 'bem' : 'problema', r.status !== 0 ? 'não está instalado como serviço' : rodando ? 'rodando' : 'parado. Reinicie o computador.');
    }
  }
  let porta = 3000, url = '', env = '';
  try { env = fs.readFileSync(path.join(API, '.env'), 'utf8'); porta = Number((/^PORT=(\d+)/m.exec(env) || [])[1] || 3000); url = (/^DATABASE_URL=(.+)$/m.exec(env) || [])[1].trim(); }
  catch (e) { por('Configuração', 'problema', 'o arquivo de configuração não foi encontrado'); }
  for (const l of env.split(/\r?\n/)) { const m = /^(BACKUP_PASTA|BACKUP_COPIA|PG_BIN)=(.+)$/.exec(l.trim()); if (m) process.env[m[1]] = m[2].trim(); }
  try { por('Sistema', (await fetch(`http://localhost:${porta}/api/health`, { signal: AbortSignal.timeout(8000) })).ok ? 'bem' : 'problema', `endereço http://localhost:${porta}`); }
  catch (e) { por('Sistema', 'problema', `não responde em http://localhost:${porta}`); }
  const { Pool } = require(path.join(API, 'node_modules', 'pg'));
  const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 5000, max: 2 });
  pool.on('error', () => {});
  let backup = null;
  try { backup = require(path.join(API, 'backup.js')); } catch (e) { /* sem backup.js */ }
  const d = await D.conferir({ pool, raiz: RAIZ, backup });
  await pool.end().catch(() => {});
  const texto = D.relatorio({ itens: [...itens, ...d.itens], errosRecentes: d.errosRecentes }, { versao: D.versaoDe(RAIZ) });
  const arquivo = path.join(RAIZ, 'relatorio-suporte.txt');
  fs.writeFileSync(arquivo, '\ufeff' + texto);
  console.log(texto);
  console.log('\nRelatório salvo em ' + arquivo);
})().catch((e) => { console.error('Não consegui fazer o diagnóstico: ' + D.limpar(e.message)); process.exitCode = 1; });
