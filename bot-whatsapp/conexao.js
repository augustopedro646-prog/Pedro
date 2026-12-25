// Conexão com o WhatsApp tipo "WhatsApp Web" (Baileys, pareado por QR Code) — mesma do Jabá, que
// já roda em produção. Não é a API oficial da Meta: existe risco de o número ser bloqueado se
// parecer robô, por isso o ritmo humano no envio e o aquecimento de número novo abaixo.
// A sessão fica salva na pasta ./auth (como uma aba do WhatsApp Web sempre logada).
const fs = require('fs');
const path = require('path');
const baileys = require('baileys');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, normalizeMessageContent } = baileys;
const { Boom } = require('@hapi/boom');
const QRCode = require('qrcode');
const { LOJA_ID, pool, telefoneLocal } = require('./config');
const { responder, RecusaDaIA, SINAL_IGNORAR } = require('./cerebro');
const sair = require('./sair');
const { versaoDoWhatsApp, esquecerVersao, mensagemAntiga, montarAck, criarControleReconexao, criarCacheTTL } = require('./reconexao');
const { acrescentarHistorico } = require('./historico');

const PASTA_AUTH = path.join(__dirname, 'auth');
const ARQ_AQUECIMENTO = path.join(__dirname, 'aquecimento-estado.json');
const ARQ_PAUSA = path.join(__dirname, 'pausa-geral.json');
const HISTORICO_MAX = 30;
// Baileys pede um logger no formato pino. Quase tudo fica em silêncio; só os pedidos de REENVIO (celular de quem não
// conseguiu abrir uma mensagem nossa) aparecem no registro, com id e endereço, nunca o conteúdo (do Jabá, 11/12/2026).
const FRASES_REENVIO = /retry|message not available|sent too many times/i;
function logReenvio(obj, msg) {
  const frase = typeof obj === 'string' ? obj : msg;
  if (!FRASES_REENVIO.test(String(frase || ''))) return;
  const k = (obj && typeof obj === 'object' && (obj.key || obj.msgAttrs || obj.attrs)) || {};
  console.log(`[reenvio] ${frase} id=${k.id || (obj && obj.msgId) || '?'} de=${k.remoteJid || k.from || '?'}`);
}
const logger = { level: 'info', child: () => logger, trace() {}, debug: logReenvio, info: logReenvio, warn() {}, error() {}, fatal() {} };
// Espera entre reconexões que NÃO zera só porque a conexão abriu (uma conexão que abre e cai logo tentava de novo a cada
// 2 s pra sempre) e contador de reenvio que sobrevive à troca de conexão (ver reconexao.js).
const controleReconexao = criarControleReconexao();
const cacheReenvio = criarCacheTTL();

// Últimas mensagens que o robô enviou (id → conteúdo): o Baileys reenvia quando o celular de quem
// recebeu não consegue abrir ("Aguardando mensagem"), e serve pra saber que uma mensagem "minha"
// foi do robô e não de uma pessoa da equipe escrevendo pelo celular.
const mensagensEnviadas = new Map();
function guardarEnviada(r) {
  try {
    if (r && r.key && r.key.id && r.message) {
      mensagensEnviadas.set(r.key.id, r.message);
      if (mensagensEnviadas.size > 2000) mensagensEnviadas.delete(mensagensEnviadas.keys().next().value);
    }
  } catch (e) { /* é só reforço */ }
}

/* ---------- Pausa geral (atendimento só pela equipe), igual ao Jabá ---------- */
let pausaGeralAtiva = false;
try { pausaGeralAtiva = !!JSON.parse(fs.readFileSync(ARQ_PAUSA, 'utf8')).pausado; } catch (e) { /* sem arquivo = robô ligado */ }
function definirPausaGeral(ativa) {
  pausaGeralAtiva = !!ativa;
  try { fs.writeFileSync(ARQ_PAUSA, JSON.stringify({ pausado: pausaGeralAtiva, em: new Date().toISOString() })); } catch (e) { console.error('pausa-geral.json:', e.message); }
  console.log(pausaGeralAtiva ? 'Robô em PAUSA GERAL (só a equipe responde).' : 'Pausa geral desligada — robô voltou a atender.');
  return pausaGeralAtiva;
}

let sock = null;
let iniciando = false;
let encerrando = false;
let estado = { estado: 'desconectado', qrDataUrl: null, numero: null };

/* ---------- Aquecimento de número novo (só aviso no painel, nunca bloqueia resposta) ---------- */
function lerAquecimento() { try { return JSON.parse(fs.readFileSync(ARQ_AQUECIMENTO, 'utf8')); } catch { return null; } }
function salvarAquecimento(d) { try { fs.writeFileSync(ARQ_AQUECIMENTO, JSON.stringify(d)); } catch (e) { console.error('aquecimento:', e.message); } }
function garantirAquecimento() {
  let a = lerAquecimento();
  if (!a) { a = { primeiraConexaoEm: Date.now(), envios: {} }; salvarAquecimento(a); }
  return a;
}
const hoje = () => new Date().toISOString().slice(0, 10);
function contarEnvio() {
  const a = garantirAquecimento();
  a.envios[hoje()] = (a.envios[hoje()] || 0) + 1;
  const limite = Date.now() - 21 * 864e5;
  Object.keys(a.envios).forEach((d) => { if (new Date(d + 'T00:00:00Z').getTime() < limite) delete a.envios[d]; });
  salvarAquecimento(a);
}
function statusAquecimento() {
  const a = garantirAquecimento();
  const dia = Math.floor((Date.now() - a.primeiraConexaoEm) / 864e5) + 1;
  const limiteHoje = dia <= 2 ? 50 : dia <= 4 ? 100 : dia <= 7 ? 150 : dia <= 14 ? 250 : null;
  return { diaAtual: dia, limiteHoje, enviadasHoje: a.envios[hoje()] || 0, aquecido: limiteHoje === null };
}

/* ---------- Envio com ritmo humano, um de cada vez ---------- */
let fila = Promise.resolve();
function naFila(fn) { const p = fila.then(fn, fn); fila = p.catch(() => {}); return p; }
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const entre = (a, b) => a + Math.random() * (b - a);
async function digitando(jid, tamanho) {
  try { await sock.sendPresenceUpdate('composing', jid); } catch {}
  await espera(Math.min(4500, Math.max(900, tamanho * entre(28, 45))));
  try { await sock.sendPresenceUpdate('paused', jid); } catch {}
}

// id do WhatsApp (parte antes do @) → jid completo que o próprio WhatsApp usou ("@s.whatsapp.net"
// ou o endereçamento novo "@lid"). Responder um "@lid" montando "@s.whatsapp.net" some sem erro.
const jidPorId = new Map();
const idDoJid = (jid) => String(jid || '').split('@')[0].split(':')[0];

// "@lid" = número escondido pelo WhatsApp: o código do jid NÃO é telefone. O telefone de verdade só
// vem quando o próprio WhatsApp informa (senderPn / remoteJidAlt). Guardado na conversa, pra achar
// o cadastro, o cashback e os pedidos dessa pessoa mesmo depois de reiniciar.
const telefonePorId = new Map();
function telefoneRealDaMensagem(msg) {
  const jid = msg.key.remoteJid || '';
  if (jid.endsWith('@s.whatsapp.net')) return telefoneLocal(idDoJid(jid));
  const pn = String(msg.key.senderPn || msg.key.remoteJidAlt || '');
  return pn.endsWith('@s.whatsapp.net') ? telefoneLocal(idDoJid(pn)) : null;
}
async function telefoneDoContato(id) {
  if (telefonePorId.has(id)) return telefonePorId.get(id);
  const jid = jidPorId.get(id) || '';
  if (jid && !jid.endsWith('@lid')) return telefoneLocal(id);
  const { rows } = await pool.query('SELECT telefone_real FROM bot_conversas WHERE loja_id = $1 AND telefone = $2', [LOJA_ID, id]).catch(() => ({ rows: [] }));
  if (rows.length && rows[0].telefone_real) { telefonePorId.set(id, rows[0].telefone_real); return rows[0].telefone_real; }
  return jid.endsWith('@lid') ? null : telefoneLocal(id);
}

// `soSeExistir`: devolve null quando o WhatsApp responde que o número não tem conta (mandar
// mensagem pra número inexistente em série é sinal de robô).
async function jidParaTelefone(telefoneLocalCliente, soSeExistir) {
  const numero = '55' + telefoneLocalCliente;
  for (const [id, jid] of jidPorId) if (telefoneLocal(id) === telefoneLocalCliente) return jid;
  try {
    const [r] = await sock.onWhatsApp(numero);
    if (r && r.exists) return r.jid;
    if (soSeExistir) return null;
  } catch {}
  return numero + '@s.whatsapp.net';
}

async function anotarFalha(id, msg) {
  await pool.query(
    `INSERT INTO bot_conversas (loja_id, telefone, ultima_falha_envio) VALUES ($1, $2, $3)
     ON CONFLICT (loja_id, telefone) DO UPDATE SET ultima_falha_envio = $3`, [LOJA_ID, id, msg]).catch(() => {});
}
// só acrescenta (sem ler e regravar o array inteiro): ver historico.js
async function acrescentar(id, mensagem, extra = {}) {
  await acrescentarHistorico(pool, LOJA_ID, id, [mensagem], HISTORICO_MAX, extra.naoLida ? 1 : 0);
}

// `destino`: id do WhatsApp de uma conversa existente, ou { telefoneLocal } pra falar com um
// cliente que talvez nunca tenha escrito (aviso de status de pedido feito no site).
// `remetente` ('equipe' | 'sistema' | 'campanha'): grava no histórico — a resposta do robô já é
// gravada pelo cérebro. Com destino.soSeExistir, não envia pra número sem WhatsApp.
async function enviarTexto(destino, texto, remetente) {
  if (SIMULADO) return enviarSimulado(destino, texto, remetente);
  if (!sock || estado.estado !== 'conectado') {
    if (typeof destino === 'string') await anotarFalha(destino, 'WhatsApp desconectado na hora do envio');
    return { ok: false, erro: 'WhatsApp desconectado' };
  }
  return naFila(async () => {
    const jid = typeof destino === 'string' ? (jidPorId.get(destino) || destino + '@s.whatsapp.net') : await jidParaTelefone(destino.telefoneLocal, destino.soSeExistir);
    if (!jid) return { ok: false, erro: 'Esse número não tem WhatsApp' };
    const id = idDoJid(jid);
    try {
      await espera(entre(400, 1200));
      await digitando(jid, texto.length);
      guardarEnviada(await sock.sendMessage(jid, { text: texto }));
      contarEnvio();
      if (remetente) await acrescentar(id, { role: 'assistant', content: texto, remetente });
      await pool.query('UPDATE bot_conversas SET ultima_falha_envio = NULL WHERE loja_id = $1 AND telefone = $2', [LOJA_ID, id]).catch(() => {});
      return { ok: true, id };
    } catch (e) {
      console.error('Falha ao enviar WhatsApp pra ' + id + ':', e.message);
      await anotarFalha(id, e.message);
      return { ok: false, erro: e.message };
    }
  });
}

async function enviarImagem(id, imagem, legenda) {
  if (!sock || estado.estado !== 'conectado') return false;
  return naFila(async () => {
    const jid = jidPorId.get(id) || id + '@s.whatsapp.net';
    try {
      await espera(entre(500, 1400));
      guardarEnviada(await sock.sendMessage(jid, { image: imagem, caption: legenda || undefined }));
      contarEnvio();
      return true;
    } catch (e) { console.error('Falha ao enviar foto:', e.message); return false; }
  });
}

async function conversaPausada(id) {
  const { rows } = await pool.query('SELECT pausado FROM bot_conversas WHERE loja_id = $1 AND telefone = $2', [LOJA_ID, id]);
  return rows.length ? rows[0].pausado : false;
}
async function chamarEquipe(id, motivo) {
  await pool.query(
    `INSERT INTO bot_conversas (loja_id, telefone, precisa_humano, pausado, pausado_em, motivo_humano) VALUES ($1, $2, true, true, now(), $3)
     ON CONFLICT (loja_id, telefone) DO UPDATE SET precisa_humano = true, pausado = true, pausado_em = now(), motivo_humano = $3`, [LOJA_ID, id, motivo]).catch(() => {});
}

async function mensagemRecebida(id, texto, nomePerfil) {
  const inicioResposta = Date.now();
  await pool.query(
    `INSERT INTO bot_conversas (loja_id, telefone, nome_perfil) VALUES ($1, $2, $3)
     ON CONFLICT (loja_id, telefone) DO UPDATE SET nome_perfil = COALESCE($3, bot_conversas.nome_perfil)`,
    [LOJA_ID, id, nomePerfil || null]).catch(() => {});
  if (sair.pediuPraSair(texto)) {
    await acrescentar(id, { role: 'user', content: texto });
    const achou = await sair.descadastrar(telefoneLocal(id)).catch(() => 0);
    if (!achou) await chamarEquipe(id, 'Pediu pra não receber mais avisos — desmarque "aceita mensagens" no cadastro dela');
    await enviarTexto(id, 'Pronto! Você não vai mais receber nossos avisos e novidades por aqui. Se precisar de qualquer coisa, é só chamar 💛', 'sistema');
    return;
  }
  if (pausaGeralAtiva || await conversaPausada(id)) {
    // Pausa geral ou humano assumiu: o robô não responde, só guarda a mensagem pro inbox do painel.
    await acrescentar(id, { role: 'user', content: texto }, { naoLida: true });
    return;
  }
  let resposta;
  try {
    resposta = await responder(texto, {
      telefone: id, telefoneLocal: await telefoneDoContato(id), nomePerfil,
      enviarImagem: (imagem, legenda) => enviarImagem(id, imagem, legenda),
    });
    await pool.query('UPDATE bot_conversas SET nao_lidas = nao_lidas + 1 WHERE loja_id = $1 AND telefone = $2', [LOJA_ID, id]).catch(() => {});
  } catch (e) {
    // Nunca deixar o cliente no vácuo: avisa, guarda a mensagem e chama a equipe.
    console.error('Resposta automática falhou pra ' + id + ':', e.message);
    await acrescentar(id, { role: 'user', content: texto }, { naoLida: true });
    await chamarEquipe(id, e instanceof RecusaDaIA ? 'O robô não soube responder essa mensagem' : 'Erro no robô: ' + e.message);
    resposta = 'Desculpa, tive um probleminha agora. Já chamei alguém da equipe pra te responder por aqui! 🙏';
    await enviarTexto(id, resposta, 'sistema');
    return;
  }
  // Empresa, propaganda ou outro robô: fica em silêncio (a conversa já ficou pausada pela ferramenta).
  if (resposta === SINAL_IGNORAR) { console.log('Robô decidiu não responder (empresa/propaganda/robô): ' + id); return; }
  // Alguém da equipe respondeu pelo celular enquanto o robô pensava: a resposta do robô não sai.
  if ((humanoFalouEm.get(id) || 0) > inicioResposta) return;
  await enviarTexto(id, resposta);
}

// Só pra teste automático (BOT_SIMULAR_ENVIO=1 junto com BOT_SEM_WHATSAPP=1): finge que está
// conectado e grava as mensagens "enviadas" no histórico sem falar com o WhatsApp.
const SIMULADO = process.env.BOT_SEM_WHATSAPP === '1' && process.env.BOT_SIMULAR_ENVIO === '1';
if (SIMULADO) estado = { estado: 'conectado', qrDataUrl: null, numero: '5500000000000' };
async function enviarSimulado(destino, texto, remetente) {
  const id = typeof destino === 'string' ? destino : '55' + destino.telefoneLocal;
  if (/falhar-envio/.test(texto)) return { ok: false, erro: 'falha simulada' };
  if (remetente) await acrescentar(id, { role: 'assistant', content: texto, remetente });
  return { ok: true, id };
}

function getStatus() {
  return { ...estado, pausaGeral: pausaGeralAtiva, aquecimento: estado.estado === 'conectado' ? statusAquecimento() : null };
}

async function desconectar() {
  if (sock) { try { await sock.logout(); } catch {} }
  estado = { estado: 'desconectado', qrDataUrl: null, numero: null };
}

/* ---------- Mensagens seguidas viram uma resposta só (igual ao Jabá) ---------- */
// O cliente manda "oi", "tem vestido 4?", "rosa" em sequência: o robô espera ele ficar uns
// segundos em silêncio e responde tudo de uma vez (uma chamada à IA, uma resposta).
const LOTE_ESPERA_MS = Number(process.env.LOTE_ESPERA_MS) || 6000;
const LOTE_MAX_MS = Number(process.env.LOTE_MAX_MS) || 30000;
const lotes = new Map();          // id → { textos, nome, inicio, timer }
const respondendo = new Set();    // id com resposta sendo gerada agora (nunca duas ao mesmo tempo)
function enfileirarParaLote(id, texto, nomePerfil) {
  let l = lotes.get(id);
  if (!l) { l = { textos: [], nome: nomePerfil, inicio: Date.now(), timer: null }; lotes.set(id, l); }
  if (texto) l.textos.push(texto);
  if (nomePerfil) l.nome = nomePerfil;
  clearTimeout(l.timer);
  const restante = Math.max(0, LOTE_MAX_MS - (Date.now() - l.inicio));
  l.timer = setTimeout(() => { fecharLote(id).catch((e) => console.error('Erro no lote de ' + id + ':', e)); }, Math.min(LOTE_ESPERA_MS, restante));
}
async function fecharLote(id) {
  const l = lotes.get(id);
  if (!l) return;
  if (respondendo.has(id)) { l.timer = setTimeout(() => { fecharLote(id).catch(() => {}); }, 700); return; }
  lotes.delete(id);
  respondendo.add(id);
  try {
    if (l.textos.length) await mensagemRecebida(id, l.textos.join('\n'), l.nome);
    else if (l.aviso) await avisarSoTexto(id);
  } finally { respondendo.delete(id); }
}

// Áudio, figurinha, vídeo...: um aviso só, no máximo um a cada 10 minutos, e nunca com a equipe atendendo.
const ultimoAvisoMidia = new Map();
async function avisarSoTexto(id) {
  if (pausaGeralAtiva || await conversaPausada(id).catch(() => true)) {
    await acrescentar(id, { role: 'user', content: '[mídia: áudio, foto, figurinha ou vídeo — abra no WhatsApp]' }, { naoLida: true }).catch(() => {});
    return;
  }
  if (Date.now() - (ultimoAvisoMidia.get(id) || 0) < 10 * 60 * 1000) return;
  ultimoAvisoMidia.set(id, Date.now());
  await enviarTexto(id, 'Recebi sua mensagem, mas por enquanto só consigo ler texto 😊 Pode escrever o que precisa?', 'sistema').catch(() => {});
}

// Eventos do WhatsApp que não são mensagem do cliente (aviso de protocolo, edição, enquete...).
const TIPOS_SEM_CONTEUDO = new Set([
  'protocolMessage', 'senderKeyDistributionMessage', 'messageContextInfo', 'pollUpdateMessage', 'pollCreationMessage',
  'keepInChatMessage', 'encReactionMessage', 'editedMessage', 'requestPhoneNumberMessage', 'peerDataOperationRequestMessage',
  'peerDataOperationRequestResponseMessage', 'bcallMessage', 'call', 'placeholderMessage', 'secretEncryptedMessage', 'albumMessage',
]);
// Só conta comercial manda esses tipos (modelo, botões, lista, catálogo): o robô não responde.
const TIPOS_SO_DE_EMPRESA = ['templateMessage', 'buttonsMessage', 'listMessage', 'interactiveMessage', 'orderMessage', 'productMessage', 'highlyStructuredMessage'];
function ehMensagemDeEmpresa(msg) {
  if (msg && msg.verifiedBizName) return true;
  const m = (msg && msg.message) || {};
  return TIPOS_SO_DE_EMPRESA.some((t) => m[t]);
}

// Alguém da equipe escreveu pro cliente PELO CELULAR do número da loja: o robô sai da conversa na
// hora (pausada) e só volta quando devolverem no painel.
const humanoFalouEm = new Map();
async function humanoFalouNaConversa(msg) {
  const jid = msg.key.remoteJid || '';
  if (!/@(s\.whatsapp\.net|lid)$/.test(jid)) return;
  const m = msg.message || {};
  if (m.reactionMessage || m.protocolMessage || m.senderKeyDistributionMessage || m.editedMessage) return;
  const meus = [sock && sock.user && sock.user.id, sock && sock.user && sock.user.lid].filter(Boolean).map(idDoJid);
  if (meus.includes(idDoJid(jid))) return; // conversa "com você mesmo"
  await espera(1500); // tempo do envio do robô se registrar
  if (msg.key.id && mensagensEnviadas.has(msg.key.id)) return; // foi o próprio robô
  const id = idDoJid(jid);
  humanoFalouEm.set(id, Date.now());
  jidPorId.set(id, jid);
  await pool.query(
    `INSERT INTO bot_conversas (loja_id, telefone, pausado, pausado_em) VALUES ($1, $2, true, now())
     ON CONFLICT (loja_id, telefone) DO UPDATE SET pausado = true, pausado_em = now()`, [LOJA_ID, id]);
  const texto = m.conversation || (m.extendedTextMessage && m.extendedTextMessage.text) || '[mídia enviada pela equipe]';
  await acrescentar(id, { role: 'assistant', content: texto, remetente: 'equipe' }).catch(() => {});
  console.log('Equipe falou com ' + id + ' pelo celular — conversa pausada até devolverem ao robô no painel.');
}

async function iniciar() {
  if (iniciando || encerrando) return;
  iniciando = true;
  if (estado.estado !== 'conectado' && !estado.qrDataUrl) estado = { estado: estado.estado === 'reconectando' ? 'reconectando' : 'conectando', qrDataUrl: null, numero: null };
  try {
    const { state, saveCreds } = await useMultiFileAuthState(PASTA_AUTH);
    // Versão atual do WhatsApp Web: com a de fábrica do Baileys, quando o WhatsApp para de aceitar,
    // toda conexão cai com código 405 e o robô fica "reconectando" pra sempre (Jabá, nov/2026).
    const version = await versaoDoWhatsApp(baileys);
    sock = makeWASocket({ auth: state, logger, printQRInTerminal: false, markOnlineOnConnect: false, ...(version ? { version } : {}),
      msgRetryCounterCache: cacheReenvio,
      getMessage: async (key) => {
        const m = mensagensEnviadas.get(key && key.id);
        console.log(`[reenvio] ${(key && key.remoteJid) || '?'} pediu de novo ${(key && key.id) || '?'} — ${m ? 'reenviando' : 'SEM o conteúdo (mensagem antiga)'}`);
        return m || undefined;
      } });
    sock.ev.on('creds.update', saveCreds);
    // Desde 03/12/2026 o WhatsApp manda o Status (story) dos contatos como uma etiqueta nova, <status>, que o Baileys 6.7.24
    // não conhece e nunca confirma: o servidor então derruba a conexão (stream:error <ack class="status">) a cada poucos
    // minutos. Confirmamos igual ao próprio Baileys faz com as outras mensagens (conserto do Jabá, 11/12/2026).
    if (sock.ws && typeof sock.ws.on === 'function') sock.ws.on('CB:status', (no) => {
      try {
        if (typeof sock.sendMessageAck === 'function') sock.sendMessageAck(no).catch((e) => console.error('[status] falha ao confirmar:', e && e.message));
        else { const ack = montarAck(no); if (ack) sock.sendNode(ack).catch((e) => console.error('[status] falha ao confirmar:', e && e.message)); }
      } catch (e) { console.error('[status] falha ao confirmar:', e && e.message); }
    });

    sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
      if (qr) estado = { estado: 'aguardando_qr', qrDataUrl: await QRCode.toDataURL(qr), numero: null };
      if (connection === 'open') {
        controleReconexao.abriu();
        estado = { estado: 'conectado', qrDataUrl: null, numero: sock.user && sock.user.id ? idDoJid(sock.user.id) : null };
        garantirAquecimento();
        console.log('WhatsApp conectado como ' + estado.numero);
      }
      if (connection === 'close') {
        const codigo = lastDisconnect && lastDisconnect.error instanceof Boom ? lastDisconnect.error.output.statusCode : undefined;
        iniciando = false;
        if (encerrando) return;
        if (codigo === DisconnectReason.loggedOut || codigo === DisconnectReason.badSession) {
          // Saiu no celular (ou sessão corrompida): apaga a sessão e o aquecimento — QR novo pode ser outro número.
          try { fs.rmSync(PASTA_AUTH, { recursive: true, force: true }); } catch {}
          try { fs.rmSync(ARQ_AQUECIMENTO, { force: true }); } catch {}
          estado = { estado: 'desconectado', qrDataUrl: null, numero: null };
          setTimeout(iniciar, 1000); // já gera um QR novo pra conectar de novo pelo painel
          return;
        }
        if (codigo === DisconnectReason.connectionReplaced) { estado = { estado: 'substituida', qrDataUrl: null, numero: null }; return; }
        if (codigo === DisconnectReason.restartRequired) { iniciar(); return; }
        if (codigo === 405) esquecerVersao(); // WhatsApp recusou a versão: busca de novo na próxima tentativa
        const q = controleReconexao.caiu();
        const ms = q.espera;
        estado = { estado: 'reconectando', qrDataUrl: null, numero: null };
        console.log(`WhatsApp caiu (código ${codigo}) — tentando de novo em ${ms / 1000}s${q.tempestade ? ` (${q.quedasNaJanela} quedas em 10 min)` : ''}`);
        setTimeout(iniciar, ms);
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      // 'notify' = ao vivo; 'append' = o que chegou enquanto o robô estava fora do ar.
      if (type !== 'notify' && type !== 'append') return;
      for (const msg of messages) {
        if (!msg.message) continue;
        const jid = msg.key.remoteJid || '';
        if (msg.key.fromMe) {
          if (type === 'notify') humanoFalouNaConversa(msg).catch((e) => console.error('Falha ao pausar conversa (equipe falou):', e.message));
          continue;
        }
        // Só conversa de pessoa: grupo, status, lista de transmissão e canal ficam de fora.
        if (!/@(s\.whatsapp\.net|lid)$/.test(jid)) continue;
        // Mensagem temporária / de visualização única chega "embrulhada": abre antes de ler.
        if (!msg.message.editedMessage) msg.message = normalizeMessageContent(msg.message) || msg.message;
        if (msg.message.reactionMessage || msg.message.associatedChildMessage) continue; // reação com emoji / cópia HD de foto
        const chaves = Object.keys(msg.message).filter((k) => k !== 'messageContextInfo' && k !== 'senderKeyDistributionMessage');
        if (!chaves.length || chaves.every((k) => TIPOS_SEM_CONTEUDO.has(k))) continue; // evento de sistema
        if (ehMensagemDeEmpresa(msg)) { console.log('Mensagem de empresa ignorada: ' + (msg.verifiedBizName || msg.pushName || '') + ' ' + jid); continue; }
        const id = idDoJid(jid);
        jidPorId.set(id, jid);
        const real = telefoneRealDaMensagem(msg);
        if (real) telefonePorId.set(id, real);
        await pool.query(
          `INSERT INTO bot_conversas (loja_id, telefone, nome_perfil, telefone_real) VALUES ($1, $2, $3, $4)
           ON CONFLICT (loja_id, telefone) DO UPDATE SET nome_perfil = COALESCE($3, bot_conversas.nome_perfil), telefone_real = COALESCE($4, bot_conversas.telefone_real)`,
          [LOJA_ID, id, msg.pushName || null, real]).catch(() => {});
        const texto = (msg.message.conversation || (msg.message.extendedTextMessage && msg.message.extendedTextMessage.text)
          || (msg.message.imageMessage && msg.message.imageMessage.caption) || '').trim();
        // Mensagem de mais de um dia que só chegou agora (robô fora do ar): vai pro painel, sem resposta atrasada.
        if (mensagemAntiga(msg)) {
          await acrescentar(id, { role: 'user', content: '[recebida com o robô fora do ar] ' + (texto || '[mídia: abra no WhatsApp]') }, { naoLida: true }).catch(() => {});
          continue;
        }
        if (!texto) {
          enfileirarParaLote(id, '', msg.pushName);
          lotes.get(id).aviso = true;
          continue;
        }
        if (pausaGeralAtiva || await conversaPausada(id).catch(() => false)) { await mensagemRecebida(id, texto, msg.pushName).catch(() => {}); continue; }
        enfileirarParaLote(id, texto, msg.pushName);
      }
    });
  } finally {
    iniciando = false;
  }
}

// Parada do serviço (reinício do Windows/NSSM): responde o que estava esperando, fecha a conexão e dá um
// tempinho pro Baileys terminar de gravar as chaves (matar no meio pode corromper a sessão).
async function encerrar() {
  encerrando = true;
  for (const id of [...lotes.keys()]) { const l = lotes.get(id); if (l) { clearTimeout(l.timer); await fecharLote(id).catch(() => {}); } }
  try { if (sock) sock.end(undefined); } catch {}
  await espera(2000);
}

module.exports = { iniciar, enviarTexto, getStatus, desconectar, mensagemRecebida, encerrar, definirPausaGeral };
