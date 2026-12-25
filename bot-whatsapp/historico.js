// Histórico da conversa (bot_conversas.mensagens) gravado SEM ler antes (do Jabá, checagem de 17/12/2026).
// Antes, o cérebro e a conexão liam o array inteiro, montavam a lista nova e regravavam por cima: o que outro caminho gravasse
// nesse meio tempo (ex.: aviso "pedido saiu pra entrega" enquanto o robô pensava) sumia. Agora cada um só ACRESCENTA as
// mensagens novas numa instrução só (o Postgres trava a linha) e o próprio banco corta pelas últimas `max`.
const SQL_ACRESCENTAR = `
INSERT INTO bot_conversas (loja_id, telefone, mensagens, atualizado_em, nao_lidas)
VALUES ($1, $2, $3::jsonb, now(), $5)
ON CONFLICT (loja_id, telefone) DO UPDATE SET mensagens = (
  SELECT COALESCE(jsonb_agg(t.e ORDER BY t.i), '[]'::jsonb)
  FROM jsonb_array_elements(
    (CASE WHEN jsonb_typeof(bot_conversas.mensagens) = 'array' THEN bot_conversas.mensagens ELSE '[]'::jsonb END) || EXCLUDED.mensagens
  ) WITH ORDINALITY AS t(e, i)
  WHERE t.i > jsonb_array_length(
    (CASE WHEN jsonb_typeof(bot_conversas.mensagens) = 'array' THEN bot_conversas.mensagens ELSE '[]'::jsonb END) || EXCLUDED.mensagens
  ) - $4::int
), atualizado_em = now(), nao_lidas = bot_conversas.nao_lidas + $5`;

/** `naoLidas`: quantas somar no contador de não lidas do painel (0 pra resposta do robô ou da equipe) */
async function acrescentarHistorico(pool, lojaId, telefone, novas, max, naoLidas = 0) {
  const lista = (Array.isArray(novas) ? novas : []).slice(-max);
  if (!lista.length) return;
  await pool.query(SQL_ACRESCENTAR, [lojaId, telefone, JSON.stringify(lista), max, naoLidas]);
}

module.exports = { acrescentarHistorico, SQL_ACRESCENTAR };
