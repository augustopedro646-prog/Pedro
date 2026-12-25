// FERRAMENTA DO DONO DO PRODUTO: gera o código de licença de um cliente (o mesmo formato e o MESMO par de chaves do Jabá:
// a chave privada que já está no computador do Jabá serve pros dois sistemas).
// A chave PRIVADA é o que permite gerar licenças: fica FORA do projeto, não vai em pacote, e não deve ser enviada a ninguém.
//   perguntando (mais fácil):  node instalador/licencas/gerar-licenca.js --perguntar [--chave "<...>\chave-privada.pem"]
//   direto:                    node instalador/licencas/gerar-licenca.js --chave "<...>\chave-privada.pem" --instalacao <número> --cliente "Nome" --plano Essencial --ate 2027-01-31
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const L = require(path.join(__dirname, '..', '..', 'api', 'licenca.js'));
const arg = (n) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : ''; };
const sair = (m) => { console.error(m); process.exit(1); };

/** "31/01/2027", "2027-01-31" ou o número de meses a partir de hoje */
function lerValidade(t, hoje = new Date()) {
  const v = String(t).trim().toLowerCase();
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  let d;
  if (m) d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
  else if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v))) d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  else if ((m = /^(\d{1,2})\s*(m|mes|mês|meses)?$/.exec(v)) && +m[1] >= 1 && +m[1] <= 36) d = new Date(Date.UTC(hoje.getFullYear(), hoje.getMonth() + +m[1], hoje.getDate()));
  else throw new Error('Não entendi a validade. Use 31/01/2027 ou o número de meses (ex.: 1).');
  if (m && v.includes('/') && (d.getUTCDate() !== +m[1] || d.getUTCMonth() !== +m[2] - 1)) throw new Error('Essa data não existe.');
  return d.toISOString().slice(0, 10);
}

async function perguntar() {
  const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout, terminal: false });
  const respostas = rl[Symbol.asyncIterator]();
  const p = async (t) => { process.stdout.write(t); const r = await respostas.next(); return r.done ? '' : r.value.trim(); };
  const arquivo = arg('chave') || path.join(require('os').homedir(), 'Documents', 'pdv-licencas', 'chave-privada.pem');
  if (!fs.existsSync(arquivo)) throw new Error('Não achei a chave privada em ' + arquivo + ' (ela fica no computador do Jabá).');
  console.log('Gerar licença de um cliente do sistema de loja\n');
  const instalacao = await p('Número da instalação (aparece em Configurações → Empresa e sistema): ');
  if (!/^[a-f0-9]{10}$/i.test(instalacao)) throw new Error('O número da instalação tem 10 letras e números.');
  const cliente = await p('Nome do cliente: ');
  const plano = await p('Plano (ex.: Essencial): ');
  const validaAte = lerValidade(await p('Válida até (31/01/2027) ou quantos meses (ex.: 1): '));
  const confere = await p(`\n${cliente} — ${plano} — até ${validaAte.split('-').reverse().join('/')}. Gerar? (s/n): `);
  rl.close();
  if (!/^s/i.test(confere)) { console.log('Nada foi gerado.'); return; }
  const codigo = L.assinar({ instalacao: instalacao.toLowerCase(), cliente, plano, validaAte }, crypto.createPrivateKey(fs.readFileSync(arquivo, 'utf8')));
  console.log('\n' + codigo + '\n');
  if (process.platform === 'win32' && require('child_process').spawnSync('clip', { input: codigo }).status === 0) console.log('O código já foi copiado: é só colar na conversa com o cliente.');
}

if (process.argv.includes('--perguntar')) perguntar().catch((e) => sair('Não gerei a licença: ' + e.message));
else {
  const arquivo = arg('chave') || sair('Informe --chave <chave-privada.pem> (ou use --perguntar).');
  console.log(L.assinar({ instalacao: arg('instalacao'), cliente: arg('cliente'), plano: arg('plano'), validaAte: lerValidade(arg('ate')) }, crypto.createPrivateKey(fs.readFileSync(arquivo, 'utf8'))));
}
