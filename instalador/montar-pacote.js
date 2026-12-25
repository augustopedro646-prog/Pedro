// MONTA O PACOTE DE INSTALAÇÃO (produto comercial, trazido do Jabá em 03/12/2026) a partir deste computador. Não altera nada do
// sistema em uso: só LÊ os arquivos e escreve na pasta de saída.
//   node instalador/montar-pacote.js --saida <pasta vazia> --assinar "C:\Users\<você>\Documents\pdv-licencas\chave-privada.pem"
// Opções: --postgres <pasta do PostgreSQL> (padrão: a maior versão em C:\Program Files\PostgreSQL), --nssm <nssm.exe>, --versao AAAA.MM.DD-HHMM
// O pacote leva o Node, o PostgreSQL e o NSSM deste computador, o sistema e as bibliotecas. NUNCA leva chaves, registros, cópias
// de segurança nem dados da Gutto: no fim há uma varredura que reprova o pacote se algo assim aparecer. O robô do WhatsApp não vai.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const RAIZ = path.join(__dirname, '..');
const API = path.join(RAIZ, 'api');
const WIN = process.platform === 'win32';
const X = WIN ? '.exe' : '';

const arg = (n, padrao) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : padrao; };
const sair = (m, c = 1) => { console.error(m); process.exit(c); };
const saida = arg('saida') || sair('Informe --saida <pasta vazia>.');
if (fs.existsSync(saida) && fs.readdirSync(saida).length) sair('A pasta de saída precisa estar vazia: ' + saida);

function acharPostgres() {
  const dado = arg('postgres');
  if (dado) return dado;
  const base = 'C:\\Program Files\\PostgreSQL';
  try {
    const v = fs.readdirSync(base).filter((x) => /^\d+(\.\d+)?$/.test(x)).sort((a, b) => parseFloat(b) - parseFloat(a))[0];
    if (v) return path.join(base, v);
  } catch (e) { /* não é Windows ou não tem */ }
  return sair('Não achei o PostgreSQL. Informe --postgres <pasta> (ex.: "C:\\Program Files\\PostgreSQL\\17").');
}
function acharNssm() {
  const dado = arg('nssm');
  if (dado) return dado;
  for (const p of ['C:\\ProgramData\\chocolatey\\lib\\NSSM\\tools\\nssm.exe', 'C:\\nssm\\win64\\nssm.exe', 'C:\\Program Files\\nssm\\win64\\nssm.exe']) if (fs.existsSync(p)) return p;
  const r = spawnSync(WIN ? 'where' : 'which', ['nssm'], { encoding: 'utf8' });
  if (r.status === 0 && r.stdout.trim()) return r.stdout.trim().split(/\r?\n/)[0];
  return null;
}
const PG = acharPostgres();
if (!fs.existsSync(path.join(PG, 'bin', 'initdb' + X))) sair('PostgreSQL não encontrado em ' + PG);
const NSSM = acharNssm();
if (WIN && !NSSM) sair('Não achei o nssm.exe (o mesmo que roda o LojaGuttoAPI). Informe --nssm <caminho>.');

const copiar = (de, para, filtro) => fs.cpSync(de, para, { recursive: true, filter: (o) => !filtro || filtro(path.relative(de, o).replace(/\\/g, '/'), o) });
const em = (...p) => path.join(saida, ...p);
const passo = (t) => console.log('· ' + t);

passo('Node e PostgreSQL (' + PG + ')');
fs.mkdirSync(em('runtime'), { recursive: true });
fs.copyFileSync(process.execPath, em('runtime', 'node' + X));
for (const d of ['bin', 'lib', 'share']) if (fs.existsSync(path.join(PG, d))) copiar(path.join(PG, d), em('pgsql', d), (rel) => !/\.(pdb|lib|a)$|^(wx[a-z0-9_]*\.dll|stackbuilder\.exe)$/i.test(rel));
fs.mkdirSync(em('ferramentas'), { recursive: true });
if (NSSM) fs.copyFileSync(NSSM, em('ferramentas', 'nssm.exe'));
// componente da Microsoft pro banco rodar num Windows limpo: só entra o instalador OFICIAL, com assinatura válida (é o mesmo do Jabá)
const REDIST = path.join(__dirname, 'terceiros', 'vc_redist.x64.exe');
if (fs.existsSync(REDIST)) {
  const v = spawnSync('powershell', ['-NoProfile', '-Command', '$s = Get-AuthenticodeSignature -LiteralPath $env:ARQ; "$($s.Status)|$($s.SignerCertificate.Subject)"'], { env: { ...process.env, ARQ: REDIST }, encoding: 'utf8', timeout: 60000 });
  if (!/^Valid\|CN=Microsoft Corporation,/.test((v.stdout || '').trim())) sair('PACOTE REPROVADO: instalador/terceiros/vc_redist.x64.exe sem assinatura válida da Microsoft: ' + (v.stdout || v.stderr || '').trim().slice(0, 200), 2);
  fs.copyFileSync(REDIST, em('ferramentas', 'vc_redist.x64.exe'));
  console.log('  componente da Microsoft incluído (assinatura conferida)');
} else console.log('  atenção: sem instalador/terceiros/vc_redist.x64.exe — num Windows limpo o componente da Microsoft terá que ser instalado à mão');

passo('o sistema (sem chaves, registros nem dados da Gutto)');
fs.mkdirSync(em('app', 'api'), { recursive: true });
// configurar-loja.js tem os valores da Gutto: não vai
for (const f of fs.readdirSync(API)) if ((/^[^._].*\.(js|sql)$/.test(f) && f !== 'configurar-loja.js') || f === 'package.json' || f === 'package-lock.json') fs.copyFileSync(path.join(API, f), em('app', 'api', f));
copiar(path.join(API, 'node_modules'), em('app', 'api', 'node_modules'), (rel) => !/(^|\/)\.(env|cache)/.test(rel));
copiar(path.join(API, 'public'), em('app', 'api', 'public'));

// licença: só a chave PÚBLICA vai no pacote; sem ela o sistema instalado não cobra licença
const PUBLICA = arg('publica', path.join(__dirname, 'licenca-publica.pem'));
if (fs.existsSync(PUBLICA)) fs.copyFileSync(PUBLICA, em('app', 'api', 'licenca-publica.pem'));
else console.log('  atenção: sem instalador/licenca-publica.pem — o pacote sai SEM controle de licença');

passo('instalador');
for (const f of ['instalar.js', 'instalar.bat', 'LEIA-ME.txt', 'atualizar.js', 'atualizar.bat', 'manifesto.js', 'permissoes.js', 'diagnostico.js', 'diagnostico.bat', 'desinstalar.js', 'desinstalar.bat']) fs.copyFileSync(path.join(__dirname, f), em(f));
// versão e lista assinada dos arquivos: sem --assinar o pacote instala, mas não atualiza uma instalação que tenha a chave do fornecedor
const agoraV = new Date(), z = (n) => String(n).padStart(2, '0');
const VERSAO = arg('versao', `${agoraV.getFullYear()}.${z(agoraV.getMonth() + 1)}.${z(agoraV.getDate())}-${z(agoraV.getHours())}${z(agoraV.getMinutes())}`);
const PRIVADA = arg('assinar');
require('./manifesto').gerar(saida, VERSAO, PRIVADA ? require('crypto').createPrivateKey(fs.readFileSync(PRIVADA, 'utf8')) : null);
console.log(`  versão ${VERSAO}${PRIVADA ? ', pacote assinado' : ' — atenção: pacote NÃO assinado (use --assinar <chave privada>)'}`);

passo('varredura: nenhuma chave, registro ou dado da loja pode estar no pacote');
const segredos = [];
for (const arq of [path.join(API, '.env'), path.join(RAIZ, 'bot-whatsapp', '.env')]) {
  if (!fs.existsSync(arq)) continue;
  for (const l of fs.readFileSync(arq, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/.exec(l);
    if (m && /(KEY|SECRET|TOKEN|PASSWORD|SENHA|DATABASE_URL)/.test(m[1])) { const v = m[2].replace(/^["']|["']$/g, ''); if (v.length >= 12) segredos.push({ nome: m[1], valor: v }); }
  }
}
const problemas = [];
let arquivos = 0, bytes = 0;
(function andar(dir) {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, d.name), rel = path.relative(saida, p).replace(/\\/g, '/');
    if (d.isDirectory()) { if (/(^|\/)(backups|auth|auth_info[^/]*|xml-nfce)$/.test(rel) && !rel.includes('node_modules') && !rel.startsWith('pgsql')) problemas.push('pasta de dados: ' + rel); andar(p); continue; }
    const t = fs.statSync(p).size; arquivos++; bytes += t;
    if (/(^|\/)\.env(\..*)?$|\.log$|\.sql\.gz$|\.dump$/.test(rel) && !rel.includes('node_modules') && !rel.startsWith('pgsql')) problemas.push('arquivo que não pode ir: ' + rel);
    if (t < 20 * 1024 * 1024 && !rel.startsWith('pgsql') && !rel.startsWith('runtime')) {
      const conteudo = fs.readFileSync(p);
      for (const s of segredos) if (conteudo.includes(s.valor)) problemas.push(`o valor de ${s.nome} apareceu em ${rel}`);
      if (!rel.includes('node_modules') && /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(conteudo.toString('latin1'))) problemas.push('chave PRIVADA dentro do pacote: ' + rel);
    }
  }
})(saida);
if (problemas.length) sair('PACOTE REPROVADO:\n  ' + [...new Set(problemas)].slice(0, 20).join('\n  '), 2);
console.log(`pacote pronto: ${arquivos} arquivos, ${Math.round(bytes / 1048576)} MB | ${segredos.length} segredos conferidos, nenhum dentro`);
