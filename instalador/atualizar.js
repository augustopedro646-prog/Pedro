// ATUALIZADOR (produto comercial, trazido do Jabá em 03/12/2026). Roda de dentro do pacote NOVO, sobre uma instalação existente.
//   Sistema-Loja-Instalador.exe                     rodado onde já existe uma instalação, chama este script (ver sistema-loja.nsi)
//   atualizar.bat                                   (administrador) atualiza C:\SistemaLoja
//   node atualizar.js --ensaio --destino <pasta>    sem serviços, pra ensaiar
// Ordem: confere o pacote → faz e confere a cópia de segurança → para o sistema → guarda a versão atual → coloca a nova (mantendo
// as senhas do .env e a chave da licença) → ajusta o banco → liga e confere. Se QUALQUER coisa falhar depois da troca, volta a versão
// e o banco anteriores sozinho. Nada é apagado: a versão anterior fica em app-anterior e, na volta, o banco que falhou é só renomeado.
// Fotos, vendas e cadastros ficam todos no banco; as cópias de segurança ficam em <pasta>\backups, fora de app.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const M = require('./manifesto');
const permissoes = require('./permissoes');

const PACOTE = __dirname;
const WIN = process.platform === 'win32';
const X = WIN ? '.exe' : '';
const arg = (n, padrao) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : padrao; };
const ENSAIO = process.argv.includes('--ensaio');
const DESTINO = path.resolve(arg('destino', 'C:\\SistemaLoja'));
const d = (...p) => path.join(DESTINO, ...p);
const SERVICO_BANCO = 'SistemaLojaBanco', SERVICO_API = 'SistemaLoja';
const NODE = () => d('runtime', 'node' + X);

// pela janela do .exe: --simples (mensagens sem acento) e --relatorio <arquivo> (o que aconteceu, pro suporte)
const historico = [];
const semAcento = (t) => (process.argv.includes('--simples') ? t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\u2192/g, '->').replace(/\u2014/g, '-') : t);
for (const nome of ['log', 'error']) { const original = console[nome].bind(console); console[nome] = (t) => { historico.push(String(t)); original(semAcento(String(t))); }; }
function gravarRelatorio() {
  const arquivo = arg('relatorio');
  if (!arquivo) return;
  let t = ['Sistema da Loja - relatório da atualização', new Date().toLocaleString('pt-BR'), `código final: ${process.exitCode || 0}`, ...historico].join('\r\n');
  const senha = banco && decodeURIComponent(banco.password);
  if (senha) t = t.split(senha).join('***');
  try { fs.writeFileSync(arquivo, '\ufeff' + t); } catch (e) { console.error('não gravei o relatório: ' + e.message); }
}

class Falha extends Error {}
class JaAtualizado extends Falha {} // não é defeito: o computador já está nesta versão (sai com o código 5)
class SemVolta extends Falha {} // ficou pela metade e não deu pra voltar sozinho (código 4: chamar o suporte)
const passo = (t) => console.log('\n> ' + t);
const feito = (t) => console.log('  ok  ' + t);
function rodar(programa, args, opcoes = {}) {
  const r = spawnSync(programa, args, { encoding: 'utf8', windowsHide: true, timeout: 600000, ...opcoes });
  if (r.status !== 0) throw new Falha(`${path.basename(programa)} falhou: ${(r.stderr || r.stdout || (r.error && r.error.message) || '').trim().slice(-500)}`);
  return r.stdout || '';
}
const pg = (n) => d('pgsql', 'bin', n + X);
let porta, banco, processoApi = null, ligueiBanco = false, trocou = false;
const conexao = () => ['-h', banco.hostname, '-p', banco.port, '-U', decodeURIComponent(banco.username)];
const comSenha = () => ({ ...process.env, PGPASSWORD: decodeURIComponent(banco.password) });

function ler() {
  for (const p of ['app/api/.env', 'dados/PG_VERSION', 'runtime/node' + X]) if (!fs.existsSync(d(p))) throw new Falha(`Não achei uma instalação completa em ${DESTINO} (falta ${p}).`);
  const env = fs.readFileSync(d('app', 'api', '.env'), 'utf8');
  porta = Number((/^PORT=(\d+)/m.exec(env) || [])[1] || 3000);
  banco = new URL((/^DATABASE_URL=(.+)$/m.exec(env) || [])[1].trim());
}
const versaoInstalada = () => { try { return JSON.parse(fs.readFileSync(d('app', 'versao.json'), 'utf8')).versao; } catch (e) { return ''; } };

function conferirPacote() {
  passo('Conferindo o pacote novo');
  let publica = null;
  const arq = d('app', 'api', 'licenca-publica.pem');
  if (fs.existsSync(arq)) publica = crypto.createPublicKey(fs.readFileSync(arq, 'utf8'));
  let m;
  try { m = M.conferir(PACOTE, publica); } catch (e) { throw new Falha(e.message); }
  const atual = versaoInstalada();
  if (atual && m.versao <= atual && !process.argv.includes('--forcar')) throw new JaAtualizado(`A instalação já está na versão ${atual}; o pacote é a ${m.versao}. Nada a fazer.`);
  feito(`pacote íntegro${m.assinado ? ' e assinado pelo fornecedor' : ''}: ${atual || 'versão anterior'} → ${m.versao}`);
  return m.versao;
}

function ligarBanco() {
  if (!ENSAIO) { spawnSync('net', ['start', SERVICO_BANCO], { windowsHide: true }); return; }
  if (spawnSync(pg('pg_ctl'), ['status', '-D', d('dados')], { windowsHide: true }).status !== 0) {
    rodar(pg('pg_ctl'), ['start', '-D', d('dados'), '-l', d('logs', 'banco.log'), '-w', '-t', '60'], { stdio: 'ignore' });
    ligueiBanco = true;
  }
}
function copiaDeSeguranca() {
  passo('Fazendo a cópia de segurança antes de mexer');
  fs.mkdirSync(d('backups'), { recursive: true });
  const antes = new Set(fs.readdirSync(d('backups')));
  // o backup.js da própria instalação já confere a cópia (pg_restore --list) e grava em BACKUP_PASTA
  rodar(NODE(), ['backup.js'], { cwd: d('app', 'api') });
  const novo = fs.readdirSync(d('backups')).filter((f) => !antes.has(f) && f.endsWith('.dump'))[0];
  if (!novo) throw new Falha('A cópia de segurança não apareceu. Nada foi alterado.');
  // nome próprio: a limpeza das cópias de hora em hora nunca apaga a cópia de antes de uma atualização; ficam as 5 últimas
  const guardada = 'antes-atualizacao-' + novo;
  renomear(d('backups', novo), d('backups', guardada));
  for (const f of fs.readdirSync(d('backups')).filter((f) => /^antes-atualizacao-.*\.dump$/.test(f)).sort().reverse().slice(5)) fs.rmSync(d('backups', f), { force: true });
  feito('cópia conferida: ' + guardada);
  return d('backups', guardada);
}
function pararSistema() {
  if (processoApi) { processoApi.kill(); processoApi = null; }
  if (!ENSAIO) {
    const r = spawnSync('net', ['stop', SERVICO_API], { encoding: 'utf8', windowsHide: true });
    if (r.status !== 0 && !/não foi iniciado|is not started|3521/i.test(r.stderr || r.stdout || '')) throw new Falha('Não consegui parar o sistema: ' + (r.stderr || r.stdout));
  }
}
const esperar = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function renomear(de, para) {
  for (let i = 0; ; i++) { try { fs.renameSync(de, para); return; } catch (e) { if (i >= 20) throw new Falha(`Não consegui mover ${path.basename(de)} (algum programa está usando a pasta): ${e.code}`); esperar(500); } }
}
// A MARCA existe só enquanto a atualização não terminou (faltou energia, desligaram o computador). Guarda em que ponto estava e qual é a
// cópia boa do banco, a de ANTES de mexer:
//   trocando   mexendo nas pastas, banco intacto            → a próxima execução desfaz sozinha e tenta de novo
//   banco      versão nova no lugar, ajustando o banco      → a próxima execução TERMINA; se não der, é com o suporte
//   voltando   devolvendo o banco à cópia, ficou no meio    → só o suporte
// Nos casos de suporte nada é copiado nem sobrescrito: um banco pela metade nunca vira "cópia boa".
const MARCA = 'atualizacao-em-andamento.txt';
const simular = (qual) => ENSAIO && arg('simular') === qual; // só nos ensaios
function marcar(fase, copia) {
  const novo = d(MARCA + '.novo'), arquivo = fs.openSync(novo, 'w');
  try { fs.writeSync(arquivo, JSON.stringify({ fase, copia, quando: new Date().toISOString() })); fs.fsyncSync(arquivo); } finally { fs.closeSync(arquivo); }
  fs.renameSync(novo, d(MARCA));
}
const desmarcar = () => fs.rmSync(d(MARCA), { force: true });
const paraOSuporte = (copia) => `Chame o suporte e não apague nada. Cópia do banco de antes da atualização: ${copia || 'na pasta ' + d('backups')}. Depois de resolvido, apagar o arquivo ${d(MARCA)}.`;
function lerMarca() {
  if (!fs.existsSync(d(MARCA))) return null;
  try { const m = JSON.parse(fs.readFileSync(d(MARCA), 'utf8')); if (['trocando', 'banco', 'voltando'].includes(m.fase)) return m; } catch (e) { /* ilegível */ }
  throw new SemVolta(`Uma atualização anterior não terminou e não sei em que ponto parou. ${paraOSuporte()}`);
}
function desfazerTroca() {
  if (!fs.existsSync(d('app-anterior', 'api', '.env'))) return false; // parou antes de mexer
  passo('A última atualização não terminou: voltando a versão guardada antes de continuar');
  try {
    pararSistema(); esperar(1500);
    if (fs.existsSync(d('app'))) { fs.rmSync(d('app-falhou'), { recursive: true, force: true }); renomear(d('app'), d('app-falhou')); }
    renomear(d('app-anterior'), d('app'));
  } catch (e) { throw new SemVolta('Não consegui desfazer a atualização que ficou pela metade: ' + e.message); }
  feito('versão guardada de volta no lugar');
  return true;
}
async function terminarAjuste(copia) {
  passo('A última atualização parou no ajuste do banco: terminando');
  try {
    ligarBanco(); pararSistema(); esperar(1500);
    permissoes.proteger(DESTINO, { ensaio: ENSAIO });
    rodar(NODE(), ['setup.js'], { cwd: d('app', 'api') });
    await ligarEConferir();
  } catch (e) { throw new SemVolta(`Não consegui terminar a atualização que ficou pela metade: ${e.message}\n${paraOSuporte(copia)}`); }
  desmarcar();
  feito('atualização anterior terminada e sistema respondendo');
}
function trocarVersao(copia) {
  passo('Colocando a versão nova (a atual fica guardada)');
  if (fs.existsSync(d('app-anterior'))) fs.rmSync(d('app-anterior'), { recursive: true, force: true });
  fs.rmSync(d('app-nova'), { recursive: true, force: true });
  fs.cpSync(path.join(PACOTE, 'app'), d('app-nova'), { recursive: true });
  marcar('trocando', copia);
  renomear(d('app'), d('app-anterior'));
  trocou = true; // daqui em diante QUALQUER falha tem que voltar a versão anterior
  if (simular('falha-na-troca')) throw new Falha('falha simulada no meio da troca');
  renomear(d('app-nova'), d('app'));
  fs.copyFileSync(d('app-anterior', 'api', '.env'), d('app', 'api', '.env'));
  if (simular('queda')) process.exit(9); // como se faltasse energia aqui
  const chave = d('app-anterior', 'api', 'licenca-publica.pem');
  if (fs.existsSync(chave) && !fs.existsSync(d('app', 'api', 'licenca-publica.pem'))) fs.copyFileSync(chave, d('app', 'api', 'licenca-publica.pem'));
  // ferramentas que ficam fora de app/
  for (const f of ['diagnostico.js', 'diagnostico.bat', 'desinstalar.js', 'desinstalar.bat']) if (fs.existsSync(path.join(PACOTE, f))) fs.copyFileSync(path.join(PACOTE, f), d(f));
  feito('versão nova no lugar; senhas e chave da licença mantidas');
}
async function ligarEConferir() {
  if (ENSAIO) {
    const log = fs.openSync(d('logs', 'sistema.log'), 'a');
    processoApi = spawn(NODE(), ['server.js'], { cwd: d('app', 'api'), stdio: ['ignore', log, log], windowsHide: true });
    fs.closeSync(log);
  } else rodar('net', ['start', SERVICO_API]);
  const url = `http://localhost:${porta}`;
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(url + '/api/health')).ok) {
        const empresa = await fetch(url + '/api/empresa'), painel = await fetch(url + '/painel-gutto.html'), usuarios = await fetch(url + '/api/lojas/1/usuarios');
        if (empresa.ok && painel.ok && usuarios.ok) return;
      }
    } catch (e) { /* subindo */ }
    if (processoApi && processoApi.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Falha('A versão nova não respondeu como deveria.');
}
async function voltar(copia, mexiNoBanco) {
  passo('ALGO DEU ERRADO — voltando para a versão anterior');
  if (mexiNoBanco) marcar('voltando', copia);
  pararSistema();
  esperar(1500);
  if (fs.existsSync(d('app'))) { fs.rmSync(d('app-falhou'), { recursive: true, force: true }); renomear(d('app'), d('app-falhou')); }
  renomear(d('app-anterior'), d('app'));
  if (mexiNoBanco) {
    const nome = decodeURIComponent(banco.pathname.slice(1)), guardado = `${nome}_falhou_${Date.now()}`;
    if (!/^[a-z0-9_]+$/i.test(nome)) throw new Falha('Nome de banco inesperado: ' + nome);
    const sql = (q) => rodar(pg('psql'), [...conexao(), '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', q], { env: comSenha() });
    sql(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${nome}' AND pid <> pg_backend_pid()`);
    sql(`ALTER DATABASE "${nome}" RENAME TO "${guardado}"`);
    if (simular('queda-na-volta')) process.exit(9);
    sql(`CREATE DATABASE "${nome}"`);
    rodar(pg('pg_restore'), [...conexao(), '-d', nome, '--exit-on-error', copia], { env: comSenha() });
    feito('banco devolvido à cópia feita antes (o que falhou foi guardado como ' + guardado + ')');
  }
  desmarcar(); // só depois que pastas E banco voltaram
  await ligarEConferir();
  feito('versão anterior de volta e funcionando');
}

(async () => {
  console.log(ENSAIO ? 'ENSAIO de atualização (sem serviços)' : 'Atualização do sistema da loja');
  let copia = null, mexiNoBanco = false, retomou = false;
  try {
    if (!ENSAIO && spawnSync('net', ['session'], { windowsHide: true }).status !== 0) throw new Falha('Abra o atualizador como administrador.');
    const marca = lerMarca();
    if (marca && marca.fase === 'voltando') throw new SemVolta(`Uma atualização anterior falhou e a devolução do banco não terminou. ${paraOSuporte(marca.copia)}`);
    if (marca && marca.fase === 'trocando') { retomou = desfazerTroca(); desmarcar(); }
    ler();
    if (marca && marca.fase === 'banco') await terminarAjuste(marca.copia);
    let versao;
    try { versao = conferirPacote(); } catch (e) {
      if (marca && marca.fase === 'banco' && e instanceof JaAtualizado) { console.log('\nPRONTO. A atualização que tinha parado no meio foi terminada.'); return; }
      throw e;
    }
    ligarBanco();
    copia = copiaDeSeguranca();
    passo('Parando o sistema'); pararSistema(); esperar(1500); feito('parado');
    trocarVersao(copia);
    passo('Protegendo a pasta do sistema'); permissoes.proteger(DESTINO, { ensaio: ENSAIO }); feito('pasta protegida');
    passo('Ajustando o banco'); marcar('banco', copia); mexiNoBanco = true;
    if (simular('queda-antes-do-ajuste')) process.exit(9);
    rodar(NODE(), ['setup.js'], { cwd: d('app', 'api') });
    feito('banco ajustado');
    if (simular('queda-no-banco')) process.exit(9);
    passo('Ligando e conferindo'); await ligarEConferir(); feito('sistema respondendo');
    desmarcar();
    console.log(`\nPRONTO. Atualizado para a versão ${versao}. A anterior continua guardada em ${d('app-anterior')}.`);
  } catch (e) {
    console.error('\nNÃO ATUALIZOU: ' + (e instanceof Falha ? e.message : e.stack));
    process.exitCode = e instanceof JaAtualizado ? 5 : e instanceof SemVolta ? 4 : 1;
    try {
      if (trocou) { await voltar(copia, mexiNoBanco); console.error('Nada se perdeu: o sistema voltou como estava.'); process.exitCode = 3; }
      else if ((copia || retomou) && !ENSAIO) spawnSync('net', ['start', SERVICO_API], { windowsHide: true });
    } catch (v) {
      console.error('\nATENÇÃO: não consegui voltar sozinho: ' + v.message + '\n' + paraOSuporte(copia));
      process.exitCode = 4;
    }
  } finally {
    if (ENSAIO) {
      if (processoApi) processoApi.kill();
      if (ligueiBanco) spawnSync(pg('pg_ctl'), ['stop', '-D', d('dados'), '-m', 'fast', '-w'], { windowsHide: true, stdio: 'ignore', timeout: 60000 });
    }
    gravarRelatorio();
  }
})();
