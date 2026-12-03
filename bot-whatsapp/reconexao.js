// Duas regras da (re)conexão ao WhatsApp, separadas aqui pra dar pra testar sem conectar.
//
// 1) VERSÃO: o Baileys traz de fábrica um número de versão do WhatsApp Web. Quando o WhatsApp para de aceitar
//    esse número, toda conexão cai com código 405 e o robô fica "reconectando" pra sempre (aconteceu no fim de
//    novembro de 2026). Por isso buscamos a versão atual antes de conectar.
// 2) MENSAGEM ANTIGA: ao voltar de uma queda, o WhatsApp entrega o que ficou acumulado. Responder agora o que o
//    cliente escreveu há dias só confunde (e muita resposta de uma vez arrisca o número).

const HORAS_PARA_RESPONDER = Number(process.env.WA_RESPONDER_ATE_HORAS) || 24;
const VALIDADE_VERSAO_MS = 6 * 3600 * 1000;
let guardada = null; // { version, em }

function comPrazo(promessa, ms) {
  let relogio;
  const prazo = new Promise((_, falhar) => { relogio = setTimeout(() => falhar(new Error('demorou demais')), ms); });
  return Promise.race([promessa, prazo]).finally(() => clearTimeout(relogio));
}

// devolve [a, b, c] ou null (null = usa a de fábrica, que é o comportamento antigo)
async function versaoDoWhatsApp(baileys, agora = Date.now()) {
  if (guardada && agora - guardada.em < VALIDADE_VERSAO_MS) return guardada.version;
  for (const nome of ['fetchLatestWaWebVersion', 'fetchLatestBaileysVersion']) {
    try {
      const r = await comPrazo(Promise.resolve(baileys[nome]({})), 10000);
      // quando a busca falha, o Baileys devolve a versão de fábrica com isLatest=false: não serve
      if (r && r.isLatest && Array.isArray(r.version)) {
        guardada = { version: r.version, em: agora };
        return r.version;
      }
    } catch (e) { /* tenta a próxima fonte */ }
  }
  return guardada ? guardada.version : null;
}

// chamado quando o WhatsApp recusa a conexão: na próxima tentativa busca de novo
function esquecerVersao() { if (guardada) guardada.em = 0; }

function mensagemAntiga(msg, agora = Date.now()) {
  const t = msg && msg.messageTimestamp; // segundos; o Baileys às vezes entrega como objeto Long
  const segundos = t && typeof t.toNumber === 'function' ? t.toNumber() : Number(t);
  if (!segundos) return false; // sem data: trata como nova (responde, como sempre)
  return agora - segundos * 1000 > HORAS_PARA_RESPONDER * 3600 * 1000;
}

module.exports = { versaoDoWhatsApp, esquecerVersao, mensagemAntiga, HORAS_PARA_RESPONDER };
