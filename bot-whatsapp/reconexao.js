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

// ---- 11/12/2026: tempestade de quedas + "Aguardando mensagem" no celular do dono ----
// 3) STATUS: desde 03/12 o WhatsApp manda o Status (story) dos contatos como uma etiqueta nova, <status>. O Baileys
//    6.7.24 não conhece e nunca confirma; o servidor então derruba a conexão com stream:error <ack class="status">
//    (Baileys #2858, corrigido só na 7.0.1). Montamos a confirmação igual ao sendMessageAck do próprio Baileys.
function montarAck(no) {
  const a = (no && no.attrs) || {};
  if (!no || !no.tag || !a.id) return null;
  const attrs = { id: a.id, class: no.tag };
  if (a.from) attrs.to = a.from;
  if (a.type) attrs.type = a.type;
  if (a.participant) attrs.participant = a.participant;
  if (a.recipient) attrs.recipient = a.recipient;
  return { tag: 'ack', attrs };
}
// id do <ack> que o servidor reclamou num stream:error (null se o erro não for desse tipo)
function ackDoErro(err) {
  const no = err && err.data;
  const f = no && no.tag === 'stream:error' && Array.isArray(no.content) ? no.content[0] : null;
  return f && f.tag === 'ack' && f.attrs && f.attrs.id ? String(f.attrs.id) : null;
}

// 4) ESPERA ENTRE RECONEXÕES: antes o contador zerava em todo 'open', então uma conexão que abria e caía logo
//    depois tentava de novo a cada 2 s pra sempre. Agora só zera se a conexão ficou de pé de verdade (90 s).
function criarControleReconexao(o = {}) {
  const agora = o.agora || Date.now;
  const ESTAVEL = o.estavelMs || 90000, JANELA = o.janelaMs || 600000, LIMITE = o.limiteTempestade || 5;
  const BASE = o.baseMs || 2000, TETO = o.tetoMs || 30000, TETO_T = o.tetoTempestadeMs || 60000;
  let tent = 0, abertoEm = null, quedas = [], ultimoAck = null, repAck = 0;
  return {
    abriu() { abertoEm = agora(); },
    estavel(ms = ESTAVEL) { return abertoEm != null && agora() - abertoEm >= ms; },
    caiu(ackId = null) {
      const t = agora();
      if (abertoEm != null && t - abertoEm >= ESTAVEL) tent = 0; // só zera se ficou de pé de verdade
      abertoEm = null;
      quedas = quedas.filter((q) => t - q < JANELA); quedas.push(t);
      if (ackId && ackId === ultimoAck) repAck++; else { ultimoAck = ackId || null; repAck = ackId ? 1 : 0; }
      tent++;
      const tempestade = quedas.length >= LIMITE;
      return { espera: Math.min(tempestade ? TETO_T : TETO, BASE * 2 ** (tent - 1)), tempestade, quedasNaJanela: quedas.length, repeticoesAck: repAck, ackId: ultimoAck };
    }
  };
}

// 5) CONTADOR DE REENVIO que sobrevive à troca de conexão (msgRetryCounterCache do Baileys). Sem isso cada
//    reconexão criava um contador novo e o limite de reenvios nunca valia.
function criarCacheTTL(ttlMs = 60 * 60 * 1000, max = 5000, agora = Date.now) {
  const m = new Map();
  const vivo = (k) => { const e = m.get(k); if (!e) return undefined; if (agora() > e.ate) { m.delete(k); return undefined; } return e; };
  return {
    get(k) { const e = vivo(k); return e ? e.v : undefined; },
    set(k, v) { m.delete(k); m.set(k, { v, ate: agora() + ttlMs }); if (m.size > max) m.delete(m.keys().next().value); return true; },
    del(k) { return m.delete(k); },
    flushAll() { m.clear(); }
  };
}

// 6) DONO PELO LID: o celular do dono conversa com o robô pelo endereço "@lid". Mandar pro número (@s.whatsapp.net)
//    mantinha uma 2ª sessão de criptografia com os mesmos aparelhos, que ficava velha -> "Aguardando mensagem".
//    Só decide quando há 1 dono e 1 LID conhecido (senão segue o jeito antigo). DONO_USAR_LID=0 desliga.
function jidsPreferidosDoDono(donos, lids, desligado = false) {
  if (desligado || !Array.isArray(donos) || donos.length !== 1 || !Array.isArray(lids) || lids.length !== 1) return null;
  return /^\d+@lid$/.test(lids[0]) ? [lids[0]] : null;
}

// 7) CURA AUTOMÁTICA: arquivos de sessão (session-<usuario>.<aparelho>.json) só dos usuários pedidos
function enderecosDeSessao(nomesArquivos, usuarios) {
  const quer = new Set([...usuarios].map(String));
  return nomesArquivos.map((f) => /^session-(\d+)\.(\d+)\.json$/.exec(f)).filter((m) => m && quer.has(m[1])).map((m) => `${m[1]}.${m[2]}`);
}
// mensagem pro dono precisa de cura? (o celular pediu reenvio 2+ vezes, ou pediu 1 vez e passou o prazo NA MESMA
// conexão sem entregar). Sem nenhum pedido de reenvio NUNCA cura: aí o mais provável é o celular estar desligado/sem
// internet, e curar só mandaria cópias repetidas que chegariam todas juntas depois.
function precisaCurar(p, agora, conexaoAtual, prazoMs = 8 * 60 * 1000) {
  if (!p || p.entregue || p.reenviada) return false;
  if (p.pedidosReenvio >= 2) return true;
  return p.pedidosReenvio >= 1 && p.conexao === conexaoAtual && agora - p.enviadaEm >= prazoMs;
}

module.exports = {
  versaoDoWhatsApp, esquecerVersao, mensagemAntiga, HORAS_PARA_RESPONDER,
  montarAck, ackDoErro, criarControleReconexao, criarCacheTTL, jidsPreferidosDoDono, enderecosDeSessao, precisaCurar
};
