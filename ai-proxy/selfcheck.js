/**
 * Autoverificarea modelelor: merg acum și cât mai merg?
 *
 * Origine: 2026-12-25. Mistral anunțase din februarie retragerea modelului de poze; am aflat abia
 * când toate pozele dădeau eroare. `.github/workflows/ai-health.yml` întreabă zilnic
 * `GET /health/ai` și trimite email dacă răspunsul nu e bun.
 *
 * Endpointul e public, deci rezultatul se ține în memorie: apelurile repetate nu costă nimic.
 */
import { config } from './config.js';
import { post } from './upstream.js';

const DAY_MS = 86_400_000;
const WARN_DAYS = 60;
const OK_TTL_MS = 6 * 3_600_000;
const FAIL_TTL_MS = 10 * 60_000;

/** „4821”, desenat: prinde și un model care nu mai citește poze, nu doar unul care lipsește. */
const SAMPLE_TEXT = '4821';
const SAMPLE_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAANwAAABQAgMAAAAPRvOxAAAADFBMVEX////Jyck/Pz8AAACukUPCAAACEElEQVR42u2VvY7TQBSFv3F+TEixQaLgp/AWaajCI5iKlhpRbEGDKNg3SKhpUkG7BfR5A/sRQsUWW7jYciVcBMjf+FCMdzciJONUFPhIlkZX92jOvedeD9SoUaNGjX+FwAK8LMYAj5IvLjqIfbzQAoFkAZNIYwASLy+yQCRpBF1JMwCjv/KCjfMxwIn7+sBdgLa/vsQCWrSSOSQ2fqcYiOTTaWQh0JSBxSijrRQYenmhLDQU0y0INIJkCoG8vO7KQlhAo6AhYJjBY3n70r8CEMjQFDDpYT5rh9e3xxf5RrxMb8e/8LbluXXeB8K8AQY5od776guK8LY+N2E54cLre2cJsDIxdzaEf/K6Hs1CC0ZTonU5Bxkt/5ydXAAofWLO5q7gOGe165bmzSmeOHpW8NXxmFRZPrk9aktlW7qqsg+tMrsFuMx+UWXZj2buvqGkS9eWfft3g0FWev7DJBagrayKznFWyvygVwbgIWcVZBrFhBaOLG6JGFoq6GwUbjajOaAUAvd72cW79q9pBOjZ9zWQ3oMOF3tt+zOwBtIevNbTg3g5kIIZLzmI1ysXlvPDeLh5ecDpXt51XxYGwp8NBk0n9rhIK78rmz4klxvGVtCZtyEgNfEVB9U3NyM6pIGnvC2dgRYmsYRS+SB55uUaRRoXLLbCfh9OgXPuH8z7BqpQ2xZv+VYfq1tXo0aN/wC/AQSQ15/VSUk0AAAAAElFTkSuQmCC';

/** Modelele la care ajung cererile aplicației, plus rezerva. */
function modelsInUse() {
  const names = [...config.allowedModels].map(name => config.modelMap[name] ?? name);
  return [...new Set([...names, config.fallbackModel].filter(Boolean))];
}

async function catalog(signal) {
  const res = await fetch(`${config.upstreamUrl}/models`, {
    headers: { Authorization: `Bearer ${config.apiKey}` },
    signal,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()).data ?? [];
}

async function readsPhotos(model, signal) {
  const messages = [
    {
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: `data:image/png;base64,${SAMPLE_PNG}` } },
        { type: 'text', text: 'Ce număr e scris în poză? Răspunde doar cu cifrele.' },
      ],
    },
  ];
  const result = await post(
    { model, messages, max_tokens: 20, temperature: 0, stream: false },
    config,
    signal
  );
  if (result.status !== 200) return `răspunde cu ${result.status} ${result.code}`.trim();
  if (result.text === null) return 'nu întoarce text';
  return result.text.replace(/\D/g, '') === SAMPLE_TEXT ? null : 'citește greșit poza de probă';
}

async function check(now) {
  const signal = AbortSignal.timeout(config.upstreamTimeoutMs);
  const models = modelsInUse();
  const [cards, tests] = await Promise.all([
    catalog(signal).catch(e => e),
    Promise.all(models.map(m => readsPhotos(m, signal).catch(() => 'nu răspunde'))),
  ]);
  const problems = [];
  const warnings = [];
  if (cards instanceof Error) warnings.push(`Lista de modele nu se poate citi (${cards.message}).`);
  models.forEach((model, i) => {
    if (tests[i]) problems.push(`${model}: ${tests[i]}`);
    if (cards instanceof Error) return;
    const card = cards.find(c => c.id === model || c.aliases?.includes(model));
    if (!card) {
      warnings.push(`${model}: nu mai e în lista Mistral`);
      return;
    }
    if (!card.deprecation) return;
    const days = Math.ceil((Date.parse(card.deprecation) - now) / DAY_MS);
    if (days > WARN_DAYS) return;
    const next = card.deprecation_replacement_model;
    warnings.push(
      `${model}: se retrage pe ${card.deprecation.slice(0, 10)}${next ? `, înlocuitor ${next}` : ''}`
    );
  });
  return { ok: problems.length === 0, models, problems, warnings };
}

let cached = null;

export function selfCheck(now = Date.now()) {
  if (!cached || now >= cached.until) {
    const entry = { until: Infinity, result: check(now) };
    entry.result.then(r => {
      entry.until = now + (r.ok ? OK_TTL_MS : FAIL_TTL_MS);
    });
    cached = entry;
  }
  return cached.result;
}

/** Doar pentru teste. */
export function __resetSelfCheck() {
  cached = null;
}
