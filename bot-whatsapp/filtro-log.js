// A biblioteca libsignal (usada pelo Baileys) imprime o objeto inteiro da sessão do WhatsApp no console, com
// chaves privadas junto, e isso ia parar nos logs do serviço. Este filtro tira só esses objetos; o resto dos
// logs passa igual. Precisa ser carregado antes de tudo no server.js.
const ehSessao = (v) => !!v && typeof v === 'object' && !!v.constructor && v.constructor.name === 'SessionEntry';

// horário de Natal/Fortaleza (UTC-3), no formato 2026-12-11T10:42:05
function carimbo(d = new Date()) { return d.toLocaleString('sv-SE', { timeZone: 'America/Fortaleza' }).replace(' ', 'T'); }

function instalar(alvo = console) {
  for (const metodo of ['log', 'info', 'warn', 'error', 'debug']) {
    const original = alvo[metodo].bind(alvo);
    alvo[metodo] = (...args) => {
      // o bloco "Closing session: SessionEntry {...}" sai inteiro
      if (ehSessao(args[0]) || (typeof args[0] === 'string' && args[0].startsWith('Closing session'))) return;
      // "Opening session", "Removing old closed session", "Session already closed": fica a frase, sem o objeto
      const resto = args.map((a) => (ehSessao(a) ? '[dados da sessão ocultados]' : a));
      // 11/12/2026: data e hora em toda linha — antes não dava pra saber QUANDO cada queda/falha aconteceu
      if (typeof resto[0] === 'string') resto[0] = `[${carimbo()}] ` + resto[0]; else resto.unshift(`[${carimbo()}]`);
      original(...resto);
    };
  }
}

module.exports = { instalar };
