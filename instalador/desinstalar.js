// DESINSTALADOR DO SISTEMA DA LOJA (do Jabá, 19/12/2026). Tira o sistema deste computador SEM perder os dados do cliente:
//   1) confere que a pasta é mesmo uma instalação do Sistema da Loja (qualquer outra pasta é recusada);
//   2) pede confirmação (digitar SIM);
//   3) faz uma CÓPIA FINAL do banco na Área de Trabalho e confere que ela abre — se a cópia falhar, para e não apaga nada;
//   4) para e remove só os serviços SistemaLoja e SistemaLojaBanco (e só se forem desta pasta) e os atalhos;
//   5) apaga a pasta.
//   desinstalar.bat                      o jeito do cliente (pede administrador; roda a partir de uma cópia no TEMP)
//   node desinstalar.js --ensaio --destino <pasta> --copia-em <pasta> --sim
//                                        ensaio sem serviços (a pasta de uma instalação feita com "instalar.js --ensaio")
// Opções: --destino <pasta> (padrão C:\SistemaLoja)  --copia-em <pasta> (padrão: Área de Trabalho)  --sim (não pergunta)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const arg = (n, padrao) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : padrao; };
const tem = (n) => process.argv.includes('--' + n);
const ENSAIO = tem('ensaio');
const DESTINO = path.resolve(arg('destino', 'C:\\SistemaLoja'));
const NOME = 'Sistema da Loja';
const SERVICO_BANCO = 'SistemaLojaBanco', SERVICO_API = 'SistemaLoja', TAREFA_BACKUP = 'Sistema da Loja - Copia de seguranca'; // a cópia roda dentro do sistema; a tarefa não existe
const WIN = process.platform === 'win32', X = WIN ? '.exe' : '';
const d = (...p) => path.join(DESTINO, ...p);
const sistema32 = (p) => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', p);

class Falha extends Error {}
const historico = [];
const dizer = (t, erro) => { historico.push(t); (erro ? console.error : console.log)(t); };
const passo = (t) => dizer('\n> ' + t);
const feito = (t) => dizer('  ok  ' + t);
const tentar = (programa, args, opc = {}) => spawnSync(programa, args, { encoding: 'latin1', windowsHide: true, timeout: 120000, ...opc });
// com a barra no fim: C:\SistemaLoja não pode "achar" um serviço de C:\SistemaLoja2. Recebe a saída do sc qc / schtasks (texto qualquer).
const dentroDaPasta = (texto, pasta) => String(texto || '').replace(/\0/g, '').toLowerCase().includes(path.resolve(pasta).toLowerCase().replace(/[\\/]+$/, '') + path.sep);
const dentroDoDestino = (texto) => dentroDaPasta(texto, DESTINO);
// a pasta B fica dentro de A (ou é a própria A)?
const contem = (a, b) => { const r = path.relative(path.resolve(a).toLowerCase(), path.resolve(b).toLowerCase()); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

/** pastas protegidas: a raiz do disco, as do Windows e as do usuário. Recusa a própria pasta e qualquer pasta que CONTENHA uma delas
 *  (C:\, C:\Users, C:\Program Files...). Só olha o caminho, antes de abrir qualquer arquivo. */
function pastaProibida(destino, ambiente = process.env, casa = os.homedir()) {
  const alvo = path.resolve(destino);
  const protegidas = [path.parse(alvo).root, ambiente.SystemRoot, ambiente.windir, ambiente.ProgramFiles, ambiente['ProgramFiles(x86)'], ambiente.ProgramW6432,
    ambiente.ProgramData, ambiente.PUBLIC, casa, ambiente.USERPROFILE, ambiente.APPDATA, ambiente.LOCALAPPDATA].filter(Boolean);
  return protegidas.some((p) => contem(alvo, p));
}

/** só aceita uma pasta que TEM tudo de uma instalação do Sistema da Loja; nunca a raiz do disco nem pastas do Windows */
function conferirInstalacao() {
  passo('Conferindo a instalação em ' + DESTINO);
  if (pastaProibida(DESTINO)) throw new Falha(`Recusado: ${DESTINO} é uma pasta protegida do Windows ou do usuário (ou contém uma). Nunca é apagada. Nada foi mexido.`);
  if (!fs.existsSync(DESTINO)) throw new Falha(`Não existe a pasta ${DESTINO}.`);
  const faltam = ['app/versao.json', 'app/api/.env', 'app/api/server.js', 'app/api/primeiro-uso.js', 'app/api/public/painel-gutto.html', 'dados/PG_VERSION', 'runtime/node' + X, 'pgsql/bin/pg_dump' + X].filter((p) => !fs.existsSync(d(...p.split('/'))));
  if (faltam.length) throw new Falha(`Recusado: ${DESTINO} não é uma instalação do ${NOME} (falta ${faltam.join(', ')}). Nada foi mexido.`);
  let versao = '';
  try { versao = JSON.parse(fs.readFileSync(d('app', 'versao.json'), 'utf8')).versao || ''; } catch (e) { /* tratado abaixo */ }
  if (!/^\d{4}\.\d{2}\.\d{2}-\d{4,6}$/.test(versao)) throw new Falha(`Recusado: a versão gravada em ${DESTINO} não é do ${NOME}. Nada foi mexido.`);
  const env = fs.readFileSync(d('app', 'api', '.env'), 'utf8');
  const url = (/^DATABASE_URL=(.+)$/m.exec(env) || [])[1];
  let banco;
  try { banco = new URL(url.trim()); } catch (e) { throw new Falha('Recusado: a instalação não tem o endereço do banco. Nada foi mexido.'); }
  // a instalação do produto usa o próprio banco "loja", no próprio computador, numa porta própria
  if (banco.pathname !== '/loja' || !['localhost', '127.0.0.1'].includes(banco.hostname)) throw new Falha('Recusado: o banco desta pasta não é o de uma instalação do ' + NOME + '. Nada foi mexido.');
  feito(`instalação do ${NOME}, versão ${versao}`);
  return { versao, banco };
}

async function confirmar() {
  if (tem('sim')) return;
  console.log(`\nIsto vai TIRAR o ${NOME} deste computador:\n  - cópia final do banco na Área de Trabalho (os dados do cliente ficam guardados nela)\n  - serviços ${SERVICO_API} e ${SERVICO_BANCO} e atalhos removidos\n  - pasta ${DESTINO} apagada`);
  const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout });
  const resposta = await new Promise((r) => rl.question('\nPara continuar, digite SIM e aperte Enter: ', (x) => { rl.close(); r(x); }));
  if (String(resposta).trim().toUpperCase() !== 'SIM') throw new Falha('Cancelado. Nada foi mexido.');
}

function pastaDaCopia() {
  const pedida = arg('copia-em');
  if (pedida) { fs.mkdirSync(pedida, { recursive: true }); return path.resolve(pedida); }
  if (ENSAIO) throw new Falha('No ensaio, informe --copia-em <pasta> (a Área de Trabalho não é usada).');
  const r = tentar(sistema32(path.join('WindowsPowerShell', 'v1.0', 'powershell.exe')), ['-NoProfile', '-NonInteractive', '-Command', "[Environment]::GetFolderPath('Desktop')"], { encoding: 'utf8' });
  const p = String(r.stdout || '').trim();
  return p && fs.existsSync(p) ? p : os.homedir();
}

let liguei = false;
function bancoLigado(banco) {
  return tentar(d('pgsql', 'bin', 'pg_isready' + X), ['-h', banco.hostname, '-p', banco.port || '5432', '-t', '3']).status === 0;
}
function ligarBanco(banco) {
  if (bancoLigado(banco)) return;
  if (ENSAIO) {
    liguei = true;
    const r = tentar(d('pgsql', 'bin', 'pg_ctl' + X), ['start', '-D', d('dados'), '-l', d('logs', 'banco.log'), '-w', '-t', '60'], { stdio: 'ignore' });
    if (r.status !== 0) throw new Falha('O banco de dados não ligou, então não deu para fazer a cópia final. Nada foi apagado.');
  } else tentar('net', ['start', SERVICO_BANCO]);
  const pausa = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  for (let i = 0; i < 30 && !bancoLigado(banco); i++) pausa();
  if (!bancoLigado(banco)) throw new Falha('O banco de dados não ligou, então não deu para fazer a cópia final. Nada foi apagado.');
}

function copiaFinal(banco) {
  passo('Fazendo a cópia final do banco (os dados do cliente)');
  const pasta = pastaDaCopia(); // antes de ligar qualquer coisa
  ligarBanco(banco);
  const z = (n) => String(n).padStart(2, '0'), a = new Date();
  const arquivo = path.join(pasta, `Sistema-Loja-copia-final-${a.getFullYear()}-${z(a.getMonth() + 1)}-${z(a.getDate())}_${z(a.getHours())}-${z(a.getMinutes())}.dump`);
  const env = { ...process.env, PGPASSWORD: decodeURIComponent(banco.password) };
  const conexao = ['-h', banco.hostname, '-p', banco.port || '5432', '-U', decodeURIComponent(banco.username)];
  const r = tentar(d('pgsql', 'bin', 'pg_dump' + X), [...conexao, '-F', 'c', '-f', arquivo, banco.pathname.slice(1)], { env, timeout: 600000 });
  if (r.status !== 0 || !fs.existsSync(arquivo) || fs.statSync(arquivo).size < 1000) {
    fs.rmSync(arquivo, { force: true });
    throw new Falha('A cópia final do banco falhou, então NADA foi apagado: ' + String(r.stderr || '').trim().slice(-300));
  }
  // a cópia tem que abrir e ter as tabelas do sistema; senão, nada é apagado
  const lista = tentar(d('pgsql', 'bin', 'pg_restore' + X), ['-l', arquivo], { encoding: 'utf8' });
  if (lista.status !== 0 || !/TABLE DATA public vendas /.test(lista.stdout || '') || !/TABLE DATA public produto_variacoes /.test(lista.stdout || '')) {
    throw new Falha(`A cópia final (${arquivo}) não passou na conferência, então NADA foi apagado.`);
  }
  feito('cópia final conferida: ' + arquivo);
  return arquivo;
}

/** remove um serviço SÓ se o programa dele estiver dentro desta instalação. `executar` é o tentar() de verdade; um teste pode
 *  passar um falso (que só anota os comandos) pra provar que serviço de outra pasta nunca é parado nem removido. */
function removerServicos(executar = tentar, ensaio = ENSAIO) {
  passo('Parando e removendo os serviços do ' + NOME);
  if (ensaio) {
    executar(d('pgsql', 'bin', 'pg_ctl' + X), ['stop', '-D', d('dados'), '-m', 'fast', '-w'], { stdio: 'ignore' });
    feito('ensaio: sem serviços; banco do ensaio desligado');
    return;
  }
  for (const [servico, remover] of [[SERVICO_API, () => executar(d('ferramentas', 'nssm.exe'), ['remove', SERVICO_API, 'confirm'])], [SERVICO_BANCO, () => executar(d('pgsql', 'bin', 'pg_ctl.exe'), ['unregister', '-N', SERVICO_BANCO])]]) {
    const q = executar('sc', ['qc', servico]);
    if (q.status !== 0) { feito(`serviço ${servico} não existe (já tinha saído)`); continue; }
    if (!dentroDoDestino(q.stdout)) { dizer(`  atenção: o serviço ${servico} não é desta pasta; deixei como está`, true); continue; }
    executar('net', ['stop', servico]);
    remover();
    if (executar('sc', ['query', servico]).status === 0) throw new Falha(`Não consegui remover o serviço ${servico}. Reinicie o computador e rode o desinstalador de novo.`);
    feito(`serviço ${servico} removido`);
  }
  const t = executar('schtasks', ['/Query', '/TN', TAREFA_BACKUP, '/XML']);
  if (t.status === 0 && dentroDoDestino(t.stdout)) { executar('schtasks', ['/Delete', '/TN', TAREFA_BACKUP, '/F']); feito('cópia diária das 04:00 removida'); }
  else if (t.status === 0) dizer('  atenção: a tarefa da cópia diária não é desta pasta; deixei como está', true);
}

function removerAtalhos() {
  if (ENSAIO) return; // no ensaio os atalhos ficam dentro da própria pasta
  passo('Removendo os atalhos');
  const pastas = [path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop'), path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs')];
  for (const p of pastas) for (const ext of ['.lnk', '.url']) fs.rmSync(path.join(p, NOME + ext), { force: true });
  feito('atalho "' + NOME + '" removido da Área de Trabalho e do menu Iniciar');
}

function apagarPasta() {
  passo('Apagando a pasta ' + DESTINO);
  if (!ENSAIO) tentar('icacls', [DESTINO, '/grant', '*S-1-5-32-544:(OI)(CI)F', '/T', '/C', '/Q']); // administradores podem apagar tudo
  try { fs.rmSync(DESTINO, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); }
  catch (e) { throw new Falha(`Os serviços já foram removidos, mas não consegui apagar ${DESTINO} (${e.code || e.message}). Reinicie o computador e apague a pasta.`); }
  feito('pasta apagada');
}

function gravarRelatorio(pasta, resultado) {
  try { fs.writeFileSync(path.join(pasta, 'Sistema-Loja-desinstalacao.txt'), '\ufeff' + [`${NOME} - desinstalação`, new Date().toLocaleString('pt-BR'), resultado, ...historico].join('\r\n')); } catch (e) { /* sem relatório, segue */ }
}

// exportado só pros testes; carregar o arquivo com require() não desinstala nada
module.exports = { pastaProibida, dentroDaPasta, removerServicos, DESTINO, SERVICO_API, SERVICO_BANCO, TAREFA_BACKUP };

if (require.main === module) (async () => {
  dizer(ENSAIO ? `ENSAIO da desinstalação do ${NOME}` : `Desinstalação do ${NOME}`);
  let copia = null, pastaRel = arg('copia-em') || null, resultado = 'RESULTADO: desinstalado';
  let fase = 'antes';
  try {
    const { banco } = conferirInstalacao();
    await confirmar();
    copia = copiaFinal(banco);
    pastaRel = path.dirname(copia);
    fase = 'removendo';
    removerServicos();
    removerAtalhos();
    apagarPasta();
    dizer(`\nPRONTO. O ${NOME} saiu deste computador. A cópia final dos dados ficou em:\n  ${copia}\nGuarde esse arquivo: com ele os dados voltam numa instalação nova.`);
  } catch (e) {
    const motivo = e instanceof Falha ? e.message : e.stack;
    resultado = 'RESULTADO: NÃO DESINSTALADO - ' + motivo;
    dizer('\nNÃO DEU CERTO: ' + motivo, true);
    if (liguei && fase === 'antes') tentar(d('pgsql', 'bin', 'pg_ctl' + X), ['stop', '-D', d('dados'), '-m', 'fast', '-w'], { stdio: 'ignore' });
    process.exitCode = fase === 'antes' ? 1 : 3;
  } finally {
    if (pastaRel && fs.existsSync(pastaRel)) gravarRelatorio(pastaRel, resultado);
  }
})();
