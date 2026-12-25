/* Nome da empresa nas telas (produto comercial, trazido do Jabá em 03/12/2026).
   As páginas continuam escritas com "Loja Gutto"; este arquivo só TROCA o texto quando o cadastro da empresa (/api/empresa)
   tem outro nome. Se o endereço falhar ou voltar o padrão, NADA muda na tela.
   Marque o que deve ser trocado com data-empresa (texto e alt do elemento e dos filhos); data-empresa-letra recebe a inicial
   (ou o logotipo, se a loja enviou um). <title> e <meta name="description"> são tratados sozinhos.
   PADRAO tem que ser igual ao de api/empresa.js. */
(function () {
  var PADRAO = { marca: 'Gutto', nomeComercial: 'Loja Gutto', segmento: 'Moda infantil', dominio: '' };
  var CHAVE = 'empresa-v1';
  var RE = /Loja Gutto|Moda infantil|moda infantil|Gutto/g;     // uma passada só: nunca troca duas vezes
  var QUAL = { 'Loja Gutto': 'nomeComercial', 'Moda infantil': 'segmento', 'moda infantil': 'segmentoMin', 'Gutto': 'marca' };

  function trocar(texto, e) {
    return texto.replace(RE, function (m) {
      var k = QUAL[m];
      if (k === 'segmentoMin') return typeof e.segmento === 'string' ? e.segmento.toLowerCase() : m;
      return typeof e[k] === 'string' && e[k] ? e[k] : m;
    });
  }
  function diferente(e) { for (var k in PADRAO) if (typeof e[k] === 'string' && e[k] !== PADRAO[k]) return true; return !!e.temLogo; }
  function quando(f) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', f); else f(); }
  function inicial(e) { var n = String(e.marca || e.nomeComercial || 'L').replace(/^(loja|casa|ateli[eê])\s+/i, ''); return (n.charAt(0) || 'L').toUpperCase(); }

  function aplicar(e) {
    try {
      if (!e || typeof e !== 'object') return;
      var completo = {}; for (var k in PADRAO) completo[k] = typeof e[k] === 'string' && e[k] ? e[k] : PADRAO[k];
      completo.instalacaoPropria = !!e.instalacaoPropria; completo.temLogo = !!e.temLogo; completo.robo = e.robo !== false;
      window.EMPRESA = completo;                  // o painel lê daqui (sempre completo)
      if (!diferente(e)) return;                  // padrão da Gutto: a página já está certa
      quando(function () {
        try {
          document.title = trocar(document.title, e);
          var meta = document.querySelector('meta[name="description"]');
          if (meta) meta.setAttribute('content', trocar(meta.getAttribute('content') || '', e));
          var marcados = document.querySelectorAll('[data-empresa]');
          for (var i = 0; i < marcados.length; i++) {
            var todos = [marcados[i]].concat([].slice.call(marcados[i].querySelectorAll('*')));
            for (var j = 0; j < todos.length; j++) {
              var el = todos[j];
              if (el.hasAttribute('alt')) el.setAttribute('alt', trocar(el.getAttribute('alt'), e));
              for (var c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 3) c.nodeValue = trocar(c.nodeValue, e);
            }
          }
          var letras = document.querySelectorAll('[data-empresa-letra]');
          for (var x = 0; x < letras.length; x++) {
            if (e.temLogo) { letras[x].textContent = ''; var img = document.createElement('img'); img.src = '/api/empresa/logo'; img.alt = ''; img.style.cssText = 'width:100%;height:100%;object-fit:contain;border-radius:inherit;background:#fff'; letras[x].appendChild(img); }
            else letras[x].textContent = inicial(completo);
          }
        } catch (x) { /* a tela nunca quebra por causa do nome */ }
      });
    } catch (x) { /* idem */ }
  }

  var guardada = null;
  try { guardada = JSON.parse(localStorage.getItem(CHAVE) || 'null'); } catch (x) {}
  window.EMPRESA = PADRAO;
  aplicar(guardada); // visita repetida: já mostra o nome certo, sem piscar o da Gutto

  function buscar() {
    return fetch('/api/empresa', { credentials: 'omit', cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (e) {
      if (!e || typeof e !== 'object') return;
      try { localStorage.setItem(CHAVE, JSON.stringify(e)); } catch (x) {}
      if (JSON.stringify(guardada) === JSON.stringify(e)) return;   // nada mudou desde a última visita
      var naTela = !!(guardada && diferente(guardada));
      if (!naTela) aplicar(e);                                       // 1ª visita: troca agora (ou só guarda o padrão)
      else location.reload();                                        // nome mudou: recarrega uma vez (cache já atualizado)
    }).catch(function () {});
  }
  try { var busca = buscar(); window.EMPRESA_PRONTA = guardada ? Promise.resolve() : busca; } catch (x) { window.EMPRESA_PRONTA = Promise.resolve(); }
})();
