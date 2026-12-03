// A biblioteca libsignal (usada pelo Baileys) imprime o objeto inteiro da sessão do WhatsApp no console, com
// chaves privadas junto, e isso ia parar nos logs do serviço. Este filtro tira só esses objetos; o resto dos
// logs passa igual. Precisa ser carregado antes de tudo no server.js.
const ehSessao = (v) => !!v && typeof v === 'object' && !!v.constructor && v.constructor.name === 'SessionEntry';

function instalar(alvo = console) {
  for (const metodo of ['log', 'info', 'warn', 'error', 'debug']) {
    const original = alvo[metodo].bind(alvo);
    alvo[metodo] = (...args) => {
      // o bloco "Closing session: SessionEntry {...}" sai inteiro
      if (ehSessao(args[0]) || (typeof args[0] === 'string' && args[0].startsWith('Closing session'))) return;
      // "Opening session", "Removing old closed session", "Session already closed": fica a frase, sem o objeto
      original(...args.map((a) => (ehSessao(a) ? '[dados da sessão ocultados]' : a)));
    };
  }
}

module.exports = { instalar };
