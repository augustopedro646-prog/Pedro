// GERA O INSTALADOR DE UM ARQUIVO SÓ (Sistema-Loja-Instalador.exe), igual ao do Jabá. Monta o pacote numa pasta temporária e embrulha
// com o NSIS (o que o electron-builder do App Loja Gutto já deixou neste computador, ou um NSIS instalado). Nada é baixado.
// Só LÊ o sistema em uso; roda em prioridade baixa pra não atrapalhar a loja.
//   node instalador/gerar-exe.js --saida C:\pacotes\Sistema-Loja-Instalador.exe --assinar "<...>\chave-privada.pem"
// Opções: --pacote <pacote já montado>  --nsis <makensis.exe>  e o que o montar-pacote.js aceita (--postgres, --nssm)
// Ensaio (sem administrador, instala numa pasta de teste): acrescentar --ensaio-destino <pasta> --ensaio-relatorio <arquivo>
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const arg = (n) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : undefined; };
const saida = arg('saida') && path.resolve(arg('saida'));
if (!saida || !/\.exe$/i.test(saida)) { console.error('Informe --saida <arquivo.exe>.'); process.exit(1); }
try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (e) { /* segue na prioridade normal */ }

function acharMakensis() {
  if (arg('nsis')) return arg('nsis');
  const cache = path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', 'nsis');
  const pasta = (fs.existsSync(cache) ? fs.readdirSync(cache) : []).filter((x) => /^nsis-\d/.test(x)).sort().map((x) => path.join(cache, x)).pop();
  const candidatos = [pasta && path.join(pasta, 'makensis.exe'), pasta && path.join(pasta, 'Bin', 'makensis.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'NSIS', 'makensis.exe'), path.join(process.env.ProgramFiles || 'C:\\Program Files', 'NSIS', 'makensis.exe')];
  const achado = candidatos.find((p) => p && fs.existsSync(p));
  // só o NSIS do electron-builder precisa que digam onde está a pasta dele; o instalado sabe sozinho
  return achado ? { exe: achado, dir: pasta && achado.startsWith(pasta) ? pasta : null } : null;
}
let nsis = acharMakensis();
if (typeof nsis === 'string') nsis = { exe: nsis, dir: null };
if (!nsis) { console.error('Não achei o NSIS. Ele vem com o electron-builder: rode "npm.cmd run build" na pasta desktop uma vez (ou informe --nsis <makensis.exe>).'); process.exit(1); }

let pacote = arg('pacote'), temporaria = null;
if (!pacote) {
  temporaria = fs.mkdtempSync(path.join(os.tmpdir(), 'sistema-loja-exe-'));
  pacote = path.join(temporaria, 'pacote');
  const repassar = ['assinar', 'postgres', 'nssm', 'versao'].flatMap((n) => (arg(n) ? ['--' + n, arg(n)] : []));
  const r = spawnSync(process.execPath, [path.join(__dirname, 'montar-pacote.js'), '--saida', pacote, ...repassar], { stdio: 'inherit' });
  if (r.status !== 0) { fs.rmSync(temporaria, { recursive: true, force: true }); process.exit(r.status || 1); }
}
const { versao } = JSON.parse(fs.readFileSync(path.join(pacote, 'manifesto.json'), 'utf8'));
const [ano, mes, dia, hora] = versao.split(/[.-]/).map(Number);
fs.mkdirSync(path.dirname(saida), { recursive: true });
const defs = { SAIDA: saida, PACOTE: path.resolve(pacote), VERSAO: versao, VERSAO_NUM: `${ano}.${mes}.${dia}.${hora % 65536}` };
if (arg('ensaio-destino')) Object.assign(defs, { ENSAIO: '1', ENSAIO_DESTINO: path.resolve(arg('ensaio-destino')), ENSAIO_RELATORIO: path.resolve(arg('ensaio-relatorio')) });
console.log('· gerando o instalador (compactar leva alguns minutos)');
const r = spawnSync(nsis.exe, ['-INPUTCHARSET', 'UTF8', '-V2', ...Object.entries(defs).map(([k, v]) => `-D${k}=${v}`), path.join(__dirname, 'sistema-loja.nsi')],
  { env: { ...process.env, ...(nsis.dir ? { NSISDIR: nsis.dir } : {}) }, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
if (temporaria) fs.rmSync(temporaria, { recursive: true, force: true });
if (r.status !== 0) { console.error('NSIS falhou:\n' + String(r.stdout + r.stderr).slice(-3000)); process.exit(1); }
const dados = fs.readFileSync(saida);
console.log(`instalador pronto: ${saida}\n  ${(dados.length / 1048576).toFixed(1)} MB | versão ${versao}\n  SHA-256 ${crypto.createHash('sha256').update(dados).digest('hex').toUpperCase()}`);
