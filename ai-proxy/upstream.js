/**
 * Apelul către provider, cu o singură a doua încercare pe modelul de rezervă.
 *
 * Aplicațiile publicate cer nume de modele compilate în ele. Providerul le poate retrage
 * oricând, iar fără rezervă un model retras oprește AI-ul pentru toți până la un release.
 */

/** Răspunsul ca text simplu; `null` = nu există text (ex. doar „gânduri”). */
export function answerText(content) {
  if (typeof content === 'string') return content.trim() ? content : null;
  if (!Array.isArray(content)) return null;
  const text = content
    .filter(chunk => chunk?.type === 'text' && typeof chunk.text === 'string')
    .map(chunk => chunk.text)
    .join('');
  return text.trim() ? text : null;
}

/** Codul de eroare al providerului, fără mesaj: mesajul poate cita din cerere. */
function errorCode(body) {
  const code = body?.type ?? body?.error?.type ?? body?.code ?? body?.error?.code;
  return typeof code === 'string' || typeof code === 'number' ? String(code).slice(0, 40) : '-';
}

function isMissingModel(status, code) {
  return status === 404 || (status === 400 && /model/i.test(code));
}

/** Efortul de gândire și locul pentru ea țin de model, deci se pun la fiecare încercare. */
function withReasoning(payload, config) {
  const always = config.alwaysReasoning[payload.model];
  if (always) {
    return {
      ...payload,
      reasoning_effort: always.effort,
      max_tokens: payload.max_tokens + always.extraTokens,
    };
  }
  return config.reasoningEffort
    ? { ...payload, reasoning_effort: config.reasoningEffort }
    : payload;
}

/** O singură încercare, fără rezervă. */
export async function post(payload, config, signal) {
  const started = Date.now();
  const res = await fetch(`${config.upstreamUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
    body: JSON.stringify(withReasoning(payload, config)),
    signal,
  });
  const raw = await res.text();
  let body = null;
  try {
    body = JSON.parse(raw);
  } catch {
    // Răspuns non-JSON: se trimite mai departe așa cum e.
  }
  const code = res.ok ? '' : errorCode(body);
  console.log(
    `[ai] model=${payload.model} status=${res.status}${code && ` code=${code}`} ms=${Date.now() - started}`
  );
  const message = body?.choices?.[0]?.message;
  const text = res.ok ? answerText(message?.content) : null;
  if (text !== null) message.content = text; // aplicația așteaptă un string
  return { status: res.status, raw, body, code, text };
}

/** @returns {Promise<{ status: number, body: string, answered: boolean }>} */
export async function complete(payload, config, signal) {
  let result = await post(payload, config, signal);
  const retry =
    (result.status === 200 && result.text === null) || isMissingModel(result.status, result.code);
  if (retry && config.fallbackModel && config.fallbackModel !== payload.model) {
    const second = await post({ ...payload, model: config.fallbackModel }, config, signal);
    if (second.status === 200) result = second;
  }
  return {
    status: result.status,
    body: result.body ? JSON.stringify(result.body) : result.raw,
    answered: result.text !== null,
  };
}
