// INSTALADOR DO SISTEMA DE LOJA (produto comercial, trazido do Jabá em 03/12/2026). Roda de dentro do pacote, com o Node que vem nele.
//   Sistema-Loja-Instalador.exe         o jeito do cliente: um arquivo só, que chama este script (ver gerar-exe.js)
//   instalar.bat                        o mesmo, a partir do pacote aberto (pede administrador): C:\SistemaLoja, banco e sistema como serviços
//   node instalar.js --ensaio --destino <pasta> --porta 3993 --porta-banco 5499
//                                       ensaio sem administrador e sem serviços: instala na pasta, confere e desliga
// Opções: --relatorio <arquivo> (grava o que aconteceu, pro suporte)  --sem-abrir  --simples (mensagens sem acento, pra janela do .exe)
// Nunca instala por cima de uma instalação existente. Se algo falhar no meio, desfaz o que ELE criou, pra dar pra tentar de novo.
// A cópia de segurança roda sozinha de hora em hora dentro do próprio sistema.
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const permissoes = require('./permissoes');

const PACOTE = __dirname;
const WIN = process.platform === 'win32';
const X = WIN ? '.exe' : '';
const arg = (n, padrao) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : padrao; };
const tem = (n) => process.argv.includes('--' + n);
const ENSAIO = tem('ensaio');
const DESTINO = path.resolve(arg('destino', 'C:\\SistemaLoja'));
const PORTA_PEDIDA = arg('porta'), PORTA_BANCO_PEDIDA = arg('porta-banco');
let PORTA = Number(PORTA_PEDIDA || 3000);
let PORTA_BANCO = Number(PORTA_BANCO_PEDIDA || 5433);
const NOME = 'Sistema da Loja'; // nome do produto (atalho, serviços, instalador). Trocar aqui e no .nsi se escolher uma marca.
const SERVICO_BANCO = 'SistemaLojaBanco', SERVICO_API = 'SistemaLoja';
const d = (...p) => path.join(DESTINO, ...p);
const PGBIN = () => d('pgsql', 'bin');
const NODE = () => d('runtime', 'node' + X);

class Falha extends Error {}
const historico = [];
const semAcento = (t) => (tem('simples') ? t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\u2192/g, '->').replace(/\u2014/g, '-') : t);
const dizer = (t, erro) => { historico.push(t); (erro ? console.error : console.log)(semAcento(t)); };
const passo = (t) => dizer('\n> ' + t);
const feito = (t) => dizer('  ok  ' + t);
function rodar(programa, args, opcoes = {}) {
  const r = spawnSync(programa, args, { encoding: 'utf8', windowsHide: true, timeout: 180000, ...opcoes });
  if (r.status !== 0) throw new Falha(`${path.basename(programa)} falhou: ${(r.stderr || r.stdout || (r.error && r.error.message) || '').trim().slice(-600)}`);
  return r.stdout || '';
}
const tentar = (programa, args) => spawnSync(programa, args, { windowsHide: true, stdio: 'ignore', timeout: 90000 });
// ocupada = alguém atende nela OU não dá pra abrir
const alguemAtende = (p) => new Promise((res) => { const s = net.connect(p, '127.0.0.1'); const fim = (v) => { s.destroy(); res(v); }; s.setTimeout(700, () => fim(false)); s.on('connect', () => fim(true)); s.on('error', () => fim(false)); });
const consigoAbrir = (p) => new Promise((res) => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
const portaLivre = async (p) => !(await alguemAtende(p)) && (await consigoAbrir(p));
/** a porta pedida na linha de comando é obrigatória; sem pedido, procura a primeira livre a partir da preferida */
async function escolherPorta(preferida, pedida, rotulo, evitar = 0) {
  const ate = pedida ? preferida : preferida + 30;
  for (let p = preferida; p <= ate; p++) if (p !== evitar && (await portaLivre(p))) return p;
  throw new Falha(pedida ? `A porta ${preferida} (${rotulo}) já está em uso.` : `Não achei porta livre ${rotulo} entre ${preferida} e ${ate}.`);
}
async function esperar(url, vezes = 90) {
  for (let i = 0; i < vezes; i++) { try { const r = await fetch(url); if (r.ok) return r; } catch (e) { /* subindo */ } await new Promise((r) => setTimeout(r, 500)); }
  return null;
}

// o banco precisa do "Microsoft Visual C++ Redistributable", que um Windows recém-instalado pode não ter
const DLLS_VC = ['vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll'];
const faltandoVC = () => DLLS_VC.filter((f) => !fs.existsSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', f)));
function garantirVisualC() {
  if (!WIN || !faltandoVC().length) return;
  const redist = path.join(PACOTE, 'ferramentas', 'vc_redist.x64.exe');
  if (ENSAIO || !fs.existsSync(redist)) throw new Falha('Falta o "Microsoft Visual C++ Redistributable (x64)" neste computador. Instale-o pelo site da Microsoft e abra o instalador de novo.');
  passo('Instalando o componente da Microsoft que falta (Visual C++)');
  const r = spawnSync(redist, ['/install', '/quiet', '/norestart'], { windowsHide: true, timeout: 600000 });
  if (![0, 3010].includes(r.status) || faltandoVC().length) throw new Falha('Não consegui instalar o componente da Microsoft (código ' + r.status + '). Reinicie o computador e tente de novo.');
  feito('componente instalado');
}

async function conferirAntes() {
  passo('Conferindo o computador');
  if (!ENSAIO && (!WIN || process.arch !== 'x64')) throw new Falha('Este instalador é para Windows de 64 bits.');
  for (const p of ['runtime/node' + X, 'pgsql/bin/initdb' + X, 'app/api/server.js', 'app/api/schema.sql', ...(ENSAIO ? [] : ['ferramentas/nssm.exe'])]) if (!fs.existsSync(path.join(PACOTE, p))) throw new Falha('Pacote incompleto: falta ' + p);
  if (fs.existsSync(DESTINO) && fs.readdirSync(DESTINO).length) throw new Falha(`O ${NOME} parece já estar instalado: a pasta ${DESTINO} tem arquivos. Por segurança, nunca instalo por cima.`);
  if (!ENSAIO && spawnSync('net', ['session'], { windowsHide: true }).status !== 0) throw new Falha('Abra o instalador como administrador.');
  garantirVisualC();
  if (!ENSAIO) for (const s of [SERVICO_BANCO, SERVICO_API]) if (spawnSync('sc', ['query', s], { windowsHide: true }).status === 0) throw new Falha(`O serviço ${s} já existe neste computador.`);
  PORTA = await escolherPorta(PORTA, PORTA_PEDIDA, 'do sistema');
  PORTA_BANCO = await escolherPorta(PORTA_BANCO, PORTA_BANCO_PEDIDA, 'do banco', PORTA);
  const raizDisco = fs.existsSync(path.dirname(DESTINO)) ? path.dirname(DESTINO) : path.parse(DESTINO).root;
  const livre = fs.statfsSync(raizDisco); if (livre.bavail * livre.bsize < 2 * 1024 ** 3) throw new Falha('Preciso de pelo menos 2 GB livres no disco.');
  rodar(path.join(PACOTE, 'pgsql', 'bin', 'initdb' + X), ['--version']);
  feito(`pasta vazia, banco executa neste computador (portas ${PORTA} e ${PORTA_BANCO})`);
}

// o que ESTA execução criou: é só isso que pode ser desfeito se der errado
const criado = { pasta: false, servicoBanco: false, servicoApi: false, atalhos: [] };

function copiarArquivos() {
  passo('Copiando os arquivos');
  criado.pasta = true;
  for (const p of ['runtime', 'pgsql', 'app', 'ferramentas']) if (fs.existsSync(path.join(PACOTE, p))) fs.cpSync(path.join(PACOTE, p), d(p), { recursive: true });
  for (const f of ['diagnostico.js', 'diagnostico.bat']) fs.copyFileSync(path.join(PACOTE, f), d(f));
  // desinstalador (cópia final do banco antes de apagar). Pacote antigo sem ele instala igual.
  for (const f of ['desinstalar.js', 'desinstalar.bat']) if (fs.existsSync(path.join(PACOTE, f))) fs.copyFileSync(path.join(PACOTE, f), d(f));
  for (const p of ['logs', 'backups']) fs.mkdirSync(d(p), { recursive: true });
  feito('arquivos em ' + DESTINO);
}

function criarBanco(senha) {
  passo('Criando o banco de dados');
  const arqSenha = d('senha-temporaria.txt');
  fs.writeFileSync(arqSenha, senha, { mode: 0o600 });
  try {
    const base = ['-D', d('dados'), '-U', 'postgres', `--pwfile=${arqSenha}`, '-A', 'scram-sha-256', '-E', 'UTF8'];
    try { rodar(path.join(PGBIN(), 'initdb' + X), base); }
    catch (e) { fs.rmSync(d('dados'), { recursive: true, force: true }); rodar(path.join(PGBIN(), 'initdb' + X), [...base, '--locale=C']); }
  } finally { fs.rmSync(arqSenha, { force: true }); }
  // registros do banco na pasta logs, um por dia da semana (não crescem pra sempre)
  fs.appendFileSync(d('dados', 'postgresql.conf'), `\n# ${NOME}\nlisten_addresses = 'localhost'\nport = ${PORTA_BANCO}\nshared_buffers = 128MB\nmax_connections = 60\n`
    + `logging_collector = on\nlog_directory = '${d('logs').replace(/\\/g, '/')}'\nlog_filename = 'banco-%a.log'\nlog_truncate_on_rotation = on\n`
    + (WIN ? '' : `unix_socket_directories = '${d('dados')}'\n`));
  feito('banco criado, ouvindo só neste computador');
}

function ligarBanco() {
  passo('Ligando o banco');
  if (ENSAIO) rodar(path.join(PGBIN(), 'pg_ctl' + X), ['start', '-D', d('dados'), '-l', d('logs', 'banco.log'), '-w', '-t', '60'], { stdio: 'ignore' });
  else {
    criado.servicoBanco = true;
    rodar(path.join(PGBIN(), 'pg_ctl.exe'), ['register', '-N', SERVICO_BANCO, '-D', d('dados'), '-S', 'auto', '-w']);
    // o banco roda como serviço de rede: precisa ler os programas e escrever nos dados e nos registros
    rodar('icacls', [DESTINO, '/grant', '*S-1-5-20:(OI)(CI)RX', '/Q']);
    for (const p of ['dados', 'logs']) rodar('icacls', [d(p), '/grant', '*S-1-5-20:(OI)(CI)F', '/T', '/Q']);
    rodar('net', ['start', SERVICO_BANCO]);
  }
  feito('banco ligado');
}

function configurar(senha) {
  passo('Preparando o sistema');
  const s = (n) => crypto.randomBytes(n).toString('hex');
  fs.writeFileSync(d('app', 'api', '.env'), [
    `PORT=${PORTA}`,
    `DATABASE_URL=postgresql://postgres:${senha}@localhost:${PORTA_BANCO}/loja`,
    `JWT_SECRET=${s(32)}`,
    'LOJA_ID=1',
    '# Instalação de cliente: a loja e o administrador são criados na tela de primeiro uso',
    'INSTALACAO_VAZIA=1',
    `BACKUP_PASTA=${d('backups')}`,
    `PG_BIN=${PGBIN()}`,
    'BACKUP_PREFIXO=loja_',
    '# Cópia de segurança fora do computador (pasta do OneDrive/Google Drive ou HD externo):',
    '# BACKUP_COPIA=',
    '',
  ].join(WIN ? '\r\n' : '\n'), { mode: 0o600 });
  rodar(NODE(), ['setup.js'], { cwd: d('app', 'api') });
  feito('tabelas criadas e senhas sorteadas só para este computador');
}

let processoApi = null;
async function ligarSistema() {
  passo('Ligando o sistema');
  if (ENSAIO) {
    const log = fs.openSync(d('logs', 'sistema.log'), 'a');
    processoApi = spawn(NODE(), ['server.js'], { cwd: d('app', 'api'), stdio: ['ignore', log, log], windowsHide: true });
    fs.closeSync(log);
  } else {
    const nssm = d('ferramentas', 'nssm.exe');
    criado.servicoApi = true;
    rodar(nssm, ['install', SERVICO_API, NODE(), 'server.js']);
    for (const [k, v] of [['AppDirectory', d('app', 'api')], ['AppStdout', d('logs', 'sistema.log')], ['AppStderr', d('logs', 'sistema-erros.log')], ['AppRotateFiles', '1'], ['AppRotateOnline', '1'], ['AppRotateBytes', '5242880'], ['Start', 'SERVICE_AUTO_START'], ['DependOnService', SERVICO_BANCO], ['DisplayName', NOME]]) rodar(nssm, ['set', SERVICO_API, k, v]);
    rodar('net', ['start', SERVICO_API]);
  }
  if (!(await esperar(`http://localhost:${PORTA}/api/health`))) throw new Falha('O sistema não respondeu.');
  const r = await fetch(`http://localhost:${PORTA}/api/primeiro-uso`);
  if (!r.ok || (await r.json()).necessario !== true) throw new Falha('O sistema subiu, mas não pediu a configuração inicial.');
  feito('sistema no ar e pronto para o primeiro uso');
}

async function testarCopia() {
  // a cópia de segurança é testada já na instalação: uma cópia que nunca rodou não vale nada
  passo('Testando a cópia de segurança');
  rodar(NODE(), ['backup.js'], { cwd: d('app', 'api') });
  const copias = fs.readdirSync(d('backups')).filter((f) => f.endsWith('.dump'));
  if (!copias.length) throw new Falha('A cópia de segurança não apareceu em ' + d('backups'));
  feito('primeira cópia feita; depois ela roda sozinha de hora em hora');
}

// atalho que abre o sistema em janela própria (sem barra de endereço), como um programa
function navegadorEmJanela() {
  const raizes = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean);
  for (const sub of ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe']) for (const r of raizes) { const p = path.join(r, sub); if (fs.existsSync(p)) return p; }
  return null;
}
function criarAtalhos() {
  passo('Criando o atalho do ' + NOME);
  const pastas = ENSAIO ? [d('atalhos')] : [path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop'), path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs')];
  const url = `http://localhost:${PORTA}/painel-gutto.html`, navegador = WIN ? navegadorEmJanela() : null;
  for (const pasta of pastas) {
    fs.mkdirSync(pasta, { recursive: true });
    const simples = () => { const u = path.join(pasta, NOME + '.url'); criado.atalhos.push(u); fs.writeFileSync(u, `[InternetShortcut]\r\nURL=${url}\r\n`); };
    if (!navegador) { simples(); continue; }
    const arquivo = path.join(pasta, NOME + '.lnk');
    criado.atalhos.push(arquivo);
    try {
      rodar(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', '$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:L_ARQ); $s.TargetPath = $env:L_ALVO; $s.Arguments = $env:L_ARGS; $s.Description = $env:L_NOME; $s.Save()'],
        { env: { ...process.env, L_ARQ: arquivo, L_ALVO: navegador, L_ARGS: `--app=${url} --no-first-run`, L_NOME: NOME } });
    } catch (e) { dizer('  atenção: não consegui criar o atalho em janela própria (' + e.message.slice(0, 200) + '); criei o atalho simples'); criado.atalhos.pop(); simples(); }
  }
  feito('atalho "' + NOME + '" ' + (ENSAIO ? 'criado na pasta do ensaio' : 'na Área de Trabalho e no menu Iniciar'));
}

function desligarEnsaio() {
  if (processoApi) { processoApi.kill(); processoApi = null; }
  if (fs.existsSync(d('dados', 'postmaster.pid'))) tentar(path.join(PGBIN(), 'pg_ctl' + X), ['stop', '-D', d('dados'), '-m', 'fast', '-w']);
}

const finalDosRegistros = () => {
  let t = '';
  try { for (const f of fs.readdirSync(d('logs'))) { const c = fs.readFileSync(d('logs', f), 'utf8').trim(); if (c) t += `\n--- ${f} (final)\n${c.slice(-3000)}\n`; } } catch (e) { /* ainda não há registros */ }
  return t;
};

async function desfazer() {
  if (!criado.pasta) return;
  passo('Desfazendo o que foi feito, para poder tentar de novo');
  if (criado.servicoApi) { tentar('net', ['stop', SERVICO_API]); tentar(d('ferramentas', 'nssm.exe'), ['remove', SERVICO_API, 'confirm']); }
  desligarEnsaio();
  if (criado.servicoBanco) { tentar('net', ['stop', SERVICO_BANCO]); tentar(path.join(PGBIN(), 'pg_ctl.exe'), ['unregister', '-N', SERVICO_BANCO]); }
  for (const a of criado.atalhos) fs.rmSync(a, { force: true });
  await new Promise((r) => setTimeout(r, 1500));
  try { fs.rmSync(DESTINO, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); feito('computador como antes'); }
  catch (e) { dizer(`  atenção: não consegui apagar a pasta ${DESTINO}. Reinicie o computador, apague a pasta e tente de novo.`, true); }
}

function gravarRelatorio(resultado, senha, registros) {
  const arquivo = arg('relatorio');
  if (!arquivo) return;
  let t = [`${NOME} - relatório da instalação`, new Date().toLocaleString('pt-BR'), `${os.type()} ${os.release()} ${process.arch}, ${Math.round(os.totalmem() / 1024 ** 3)} GB de memória`, resultado, ...historico, registros].join('\r\n');
  if (senha) t = t.split(senha).join('***');
  try { fs.writeFileSync(arquivo, '\ufeff' + t); } catch (e) { console.error('não gravei o relatório: ' + e.message); }
}

(async () => {
  dizer(ENSAIO ? 'ENSAIO de instalação (sem serviços, nada permanente)' : 'Instalação do ' + NOME);
  const senha = crypto.randomBytes(18).toString('hex');
  let resultado = 'RESULTADO: instalado', registros = '';
  try {
    await conferirAntes();
    copiarArquivos();
    criarBanco(senha);
    ligarBanco();
    configurar(senha);
    passo('Protegendo a pasta do sistema');
    permissoes.proteger(DESTINO, { ensaio: ENSAIO });
    feito('só o Windows e os administradores podem mudar os arquivos; senhas e banco fechados');
    await ligarSistema();
    await testarCopia();
    criarAtalhos();
    if (ENSAIO && tem('simular-falha')) throw new Falha('falha simulada pelo ensaio');
    if (!ENSAIO && !tem('sem-abrir')) spawn('explorer', [criado.atalhos[0]], { detached: true, stdio: 'ignore' }).unref();
    dizer('\nPRONTO. ' + (ENSAIO ? 'Ensaio concluído sem erros.' : `Abra o atalho "${NOME}" na Área de Trabalho e configure a loja.`));
  } catch (e) {
    const motivo = e instanceof Falha ? e.message : e.stack;
    resultado = 'RESULTADO: NÃO INSTALADO - ' + motivo;
    dizer('\nNÃO DEU CERTO: ' + motivo, true);
    registros = finalDosRegistros();
    await desfazer();
    process.exitCode = 1;
  } finally {
    if (ENSAIO && !tem('deixar-ligado')) desligarEnsaio();
    gravarRelatorio(resultado, senha, registros);
  }
})();
