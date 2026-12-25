// Lista dos arquivos de um pacote (produto comercial, igual ao do Jabá): versão + impressão digital de cada arquivo do sistema,
// assinada pelo dono do produto. O atualizador confere antes de tocar em qualquer coisa: pacote incompleto, alterado ou de outra origem é recusado.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function listar(pasta) {
  const lista = {};
  (function andar(d) {
    for (const x of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, x.name);
      if (x.isDirectory()) andar(p);
      else lista[path.relative(pasta, p).replace(/\\/g, '/')] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    }
  })(path.join(pasta, 'app'));
  return Object.fromEntries(Object.keys(lista).sort().map((k) => [k, lista[k]]));
}
const texto = (versao, arquivos) => Buffer.from(JSON.stringify({ versao, arquivos }));

function gerar(pasta, versao, chavePrivada = null) {
  fs.writeFileSync(path.join(pasta, 'app', 'versao.json'), JSON.stringify({ versao }));
  const arquivos = listar(pasta);
  const m = { versao, arquivos, ...(chavePrivada ? { assinatura: crypto.sign(null, texto(versao, arquivos), chavePrivada).toString('base64') } : {}) };
  fs.writeFileSync(path.join(pasta, 'manifesto.json'), JSON.stringify(m));
  return m;
}

/** devolve {versao, assinado} ou lança Error explicando. Com chave pública instalada, só aceita pacote assinado por ela. */
function conferir(pasta, chavePublica = null) {
  let m;
  try { m = JSON.parse(fs.readFileSync(path.join(pasta, 'manifesto.json'), 'utf8')); } catch (e) { throw new Error('Este pacote não tem a lista de arquivos (manifesto). Monte o pacote de novo.'); }
  if (!/^\d{4}\.\d{2}\.\d{2}-\d{4,6}$/.test(m.versao || '')) throw new Error('Versão do pacote inválida.');
  const agora = listar(pasta);
  const esperados = Object.keys(m.arquivos || {}), tem = Object.keys(agora);
  const faltam = esperados.filter((k) => !agora[k]), sobram = tem.filter((k) => !m.arquivos[k]), mudaram = esperados.filter((k) => agora[k] && agora[k] !== m.arquivos[k]);
  if (faltam.length || sobram.length || mudaram.length) throw new Error(`Pacote incompleto ou alterado (faltam ${faltam.length}, sobram ${sobram.length}, mudaram ${mudaram.length}: ${[...faltam, ...sobram, ...mudaram].slice(0, 3).join(', ')}). Copie o pacote de novo.`);
  if (chavePublica) {
    let certo = false;
    try { certo = !!m.assinatura && crypto.verify(null, texto(m.versao, m.arquivos), chavePublica, Buffer.from(m.assinatura, 'base64')); } catch (e) { certo = false; }
    if (!certo) throw new Error('Este pacote não foi assinado pelo fornecedor deste sistema. Atualização recusada.');
  }
  return { versao: m.versao, assinado: !!chavePublica };
}

module.exports = { listar, gerar, conferir };
