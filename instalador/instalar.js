// INSTALADOR DO SISTEMA DE LOJA (produto comercial, trazido do Jabá em 03/12/2026). Roda de dentro do pacote, com o Node que vem nele.
//   instalar.bat                        instalação de verdade (pede administrador): C:\SistemaLoja, banco e sistema como serviços do Windows
//   node instalar.js --ensaio --destino <pasta> --porta 3993 --porta-banco 5499
//                                       ensaio sem administrador e sem serviços: instala na pasta, confere e desliga
// Nunca instala por cima de uma instalação existente. A cópia de segurança roda sozinha de hora em hora dentro do próprio sistema.
const fs = require('fs');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const PACOTE = __dirname;
const WIN = process.platform === 'win32';
const X = WIN ? '.exe' : '';
const arg = (n, padrao) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : padrao; };
const ENSAIO = process.argv.includes('--ensaio');
const DESTINO = path.resolve(arg('destino', 'C:\\SistemaLoja'));
const PORTA = Number(arg('porta', 3000));
const PORTA_BANCO = Number(arg('porta-banco', 5433));
const SERVICO_BANCO = 'SistemaLojaBanco', SERVICO_API = 'SistemaLoja';
const d = (...p) => path.join(DESTINO, ...p);
const PGBIN = () => d('pgsql', 'bin');
const NODE = () => d('runtime', 'node' + X);

class Falha extends Error {}
const passo = (t) => console.log('\n> ' + t);
const feito = (t) => console.log('  ok  ' + t);
function rodar(programa, args, opcoes = {}) {
  const r = spawnSync(programa, args, { encoding: 'utf8', windowsHide: true, timeout: 180000, ...opcoes });
  if (r.status !== 0) throw new Falha(`${path.basename(programa)} falhou: ${(r.stderr || r.stdout || (r.error && r.error.message) || '').trim().slice(-600)}`);
  return r.stdout || '';
}
const portaLivre = (p) => new Promise((res) => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
async function esperar(url, vezes = 60) {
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
  if (fs.existsSync(DESTINO) && fs.readdirSync(DESTINO).length) throw new Falha(`A pasta ${DESTINO} já tem arquivos. Por segurança, nunca instalo por cima.`);
  if (!ENSAIO && spawnSync('net', ['session'], { windowsHide: true }).status !== 0) throw new Falha('Abra o instalar.bat como administrador.');
  garantirVisualC();
  if (!ENSAIO) for (const s of [SERVICO_BANCO, SERVICO_API]) if (spawnSync('sc', ['query', s], { windowsHide: true }).status === 0) throw new Falha(`O serviço ${s} já existe neste computador.`);
  for (const [rotulo, p] of [['do sistema', PORTA], ['do banco', PORTA_BANCO]]) if (!(await portaLivre(p))) throw new Falha(`A porta ${p} (${rotulo}) já está em uso.`);
  const raizDisco = fs.existsSync(path.dirname(DESTINO)) ? path.dirname(DESTINO) : path.parse(DESTINO).root;
  const livre = fs.statfsSync(raizDisco); if (livre.bavail * livre.bsize < 2 * 1024 ** 3) throw new Falha('Preciso de pelo menos 2 GB livres no disco.');
  rodar(path.join(PACOTE, 'pgsql', 'bin', 'initdb' + X), ['--version']);
  feito('pasta vazia, portas livres, banco executa neste computador');
}

function copiarArquivos() {
  passo('Copiando os arquivos');
  for (const p of ['runtime', 'pgsql', 'app', 'ferramentas']) if (fs.existsSync(path.join(PACOTE, p))) fs.cpSync(path.join(PACOTE, p), d(p), { recursive: true });
  for (const f of ['diagnostico.js', 'diagnostico.bat']) fs.copyFileSync(path.join(PACOTE, f), d(f));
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
  fs.appendFileSync(d('dados', 'postgresql.conf'), `\n# Sistema da loja\nlisten_addresses = 'localhost'\nport = ${PORTA_BANCO}\nshared_buffers = 128MB\nmax_connections = 60\n`
    + (WIN ? '' : `unix_socket_directories = '${d('dados')}'\n`));
  feito('banco criado, ouvindo só neste computador');
}

function ligarBanco() {
  passo('Ligando o banco');
  if (ENSAIO) rodar(path.join(PGBIN(), 'pg_ctl' + X), ['start', '-D', d('dados'), '-l', d('logs', 'banco.log'), '-w', '-t', '60'], { stdio: 'ignore' });
  else {
    rodar(path.join(PGBIN(), 'pg_ctl.exe'), ['register', '-N', SERVICO_BANCO, '-D', d('dados'), '-S', 'auto', '-w']);
    // o banco roda como serviço de rede: precisa poder escrever na própria pasta
    rodar('icacls', [d('dados'), '/grant', '*S-1-5-20:(OI)(CI)F', '/T', '/Q']);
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
  } else {
    const nssm = d('ferramentas', 'nssm.exe');
    rodar(nssm, ['install', SERVICO_API, NODE(), 'server.js']);
    for (const [k, v] of [['AppDirectory', d('app', 'api')], ['AppStdout', d('logs', 'sistema.log')], ['AppStderr', d('logs', 'sistema-erros.log')], ['AppRotateFiles', '1'], ['AppRotateOnline', '1'], ['AppRotateBytes', '5242880'], ['Start', 'SERVICE_AUTO_START'], ['DependOnService', SERVICO_BANCO], ['DisplayName', 'Sistema da loja']]) rodar(nssm, ['set', SERVICO_API, k, v]);
    rodar('net', ['start', SERVICO_API]);
  }
  if (!(await esperar(`http://localhost:${PORTA}/api/health`))) throw new Falha('O sistema não respondeu. Veja a pasta logs.');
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

function desligarEnsaio() {
  if (processoApi) { processoApi.kill(); processoApi = null; }
  if (fs.existsSync(d('dados', 'postmaster.pid'))) spawnSync(path.join(PGBIN(), 'pg_ctl' + X), ['stop', '-D', d('dados'), '-m', 'fast', '-w'], { windowsHide: true, stdio: 'ignore', timeout: 60000 });
}

(async () => {
  console.log(ENSAIO ? 'ENSAIO de instalação (sem serviços, nada permanente)' : 'Instalação do sistema da loja');
  try {
    await conferirAntes();
    copiarArquivos();
    const senha = crypto.randomBytes(18).toString('hex');
    criarBanco(senha);
    ligarBanco();
    configurar(senha);
    await ligarSistema();
    await testarCopia();
    if (!ENSAIO) spawn('cmd', ['/c', 'start', '', `http://localhost:${PORTA}/primeiro-uso.html`], { detached: true, stdio: 'ignore' }).unref();
    console.log('\nPRONTO. ' + (ENSAIO ? 'Ensaio concluído sem erros.' : `Abra http://localhost:${PORTA}/primeiro-uso.html para configurar a loja.`));
  } catch (e) {
    console.error('\nNÃO DEU CERTO: ' + (e instanceof Falha ? e.message : e.stack));
    process.exitCode = 1;
  } finally {
    if (ENSAIO && !process.argv.includes('--deixar-ligado')) desligarEnsaio();
  }
})();
