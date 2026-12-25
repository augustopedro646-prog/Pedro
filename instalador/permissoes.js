// PERMISSÕES DA PASTA INSTALADA (do Jabá, 03/12/2026). Uma pasta nova em C:\ herda "qualquer usuário do Windows pode mudar", e o sistema roda com
// poder total: quem trocasse um arquivo passaria a mandar no computador. Aqui: só o Windows e os administradores mudam; os outros só leem
// o programa; senhas, banco, registros e cópias de segurança ficam fechados. Usa os códigos fixos dos grupos (valem em qualquer idioma).
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SISTEMA = '*S-1-5-18', ADMINISTRADORES = '*S-1-5-32-544', USUARIOS = '*S-1-5-32-545';
const BANCO = '*S-1-5-20'; // "Serviço de rede": é com ele que o banco roda
const sistema32 = (p) => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', p);

function usuarioAtual() {
  const r = spawnSync(sistema32('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  const m = /(S-1-5-[\d-]+)/.exec(r.stdout || '');
  if (r.status !== 0 || !m) throw new Error('não descobri o usuário do Windows');
  return '*' + m[1];
}
function icacls(args) {
  const r = spawnSync(sistema32('icacls.exe'), args, { encoding: 'latin1', windowsHide: true, timeout: 300000 });
  if (r.status !== 0) throw new Error(`não consegui proteger ${args[0]}: ${String(r.stderr || r.stdout || (r.error && r.error.message) || '').trim().slice(-300)}`);
}

/** `ensaio`: roda sem administrador, então quem está ensaiando também mantém o controle (senão nem apaga a pasta depois) */
function proteger(destino, { ensaio = false } = {}) {
  if (process.platform !== 'win32') return; // ensaio fora do Windows: as permissões são do Windows
  const d = (...p) => path.join(destino, ...p);
  const eu = ensaio ? usuarioAtual() : null;
  // /inheritance:r tira o que vinha de C:\ ; /grant:r põe exatamente estas permissões, que os arquivos de dentro herdam
  const so = (alvo, regras, pasta = true) => {
    const marca = pasta ? ':(OI)(CI)' : ':';
    icacls([alvo, '/inheritance:r', '/grant:r', ...[...regras, ...(eu ? [[eu, 'F']] : [])].map(([quem, o]) => quem + marca + o), '/Q']);
  };
  const donos = [[SISTEMA, 'F'], [ADMINISTRADORES, 'F']];
  // o dono de um arquivo pode mudar as permissões dele: passa para os administradores (se não der, as permissões abaixo já protegem)
  if (!ensaio) spawnSync(sistema32('icacls.exe'), [destino, '/setowner', ADMINISTRADORES, '/T', '/C', '/Q'], { windowsHide: true, stdio: 'ignore', timeout: 300000 });
  so(destino, [...donos, [BANCO, 'RX'], [USUARIOS, 'RX']]);
  for (const p of ['dados', 'logs']) if (fs.existsSync(d(p))) so(d(p), [...donos, [BANCO, 'F']]);
  if (fs.existsSync(d('backups'))) so(d('backups'), donos);
  for (const p of ['app', 'app-anterior', 'app-falhou']) { const arq = d(p, 'api', '.env'); if (fs.existsSync(arq)) so(arq, donos, false); }
}

module.exports = { proteger, usuarioAtual };
