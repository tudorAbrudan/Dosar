/**
 * Modelele cerute de aplicațiile deja publicate → modelele Mistral de azi.
 *
 * Origine: 2026-12-25. Mistral a retras `pixtral-large-latest` (orice poză dădea 400), iar
 * `mistral-large-latest` a ajuns la un model care „gândește” mereu: consuma tot
 * `max_tokens` și întorcea o listă în loc de text. Dosar AI părea fără credit pentru toți.
 *
 * Pozele merg la Large 4: singurul care a citit corect seria de șasiu de pe un talon șters.
 */
const DEFAULT_MODEL_MAP = {
  'mistral-large-latest': 'mistral-medium-3-5',
  'pixtral-large-latest': 'mistral-large-4',
};

/**
 * Modele care gândesc mereu: refuză `reasoning_effort: none`, iar gândirea consumă din
 * `max_tokens`-ul cerut de aplicație (un bon cu 400 rămânea fără răspuns). Primesc cel mai mic
 * efort acceptat și loc separat pentru gândire.
 */
const ALWAYS_REASONING = {
  'mistral-large-4': { effort: 'low', extraTokens: 4000 },
};

/**
 * Configurare proxy — totul din env, nimic hardcodat.
 *
 * Singurul secret e MISTRAL_API_KEY. Restul sunt plafoane: sunt aici ca să le
 * poți strânge fără redeploy de cod și, mai ales, fără release în App Store.
 */

const num = (name, fallback) => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`${name} trebuie să fie un număr pozitiv, am primit: ${raw}`);
  }
  return n;
};

export const config = {
  port: num('PORT', 8080),

  /**
   * Cheia providerului din spate. Numele `MISTRAL_*` sunt păstrate ca alias ca
   * să nu pice serviciul la o redenumire de variabile în timpul unui incident.
   */
  apiKey: process.env.AI_UPSTREAM_API_KEY ?? process.env.MISTRAL_API_KEY ?? '',
  upstreamUrl: (
    process.env.AI_UPSTREAM_URL ??
    process.env.MISTRAL_URL ??
    'https://api.mistral.ai/v1'
  ).replace(/\/$/, ''),

  /**
   * Traducere nume de model: ce trimite aplicația → ce cere providerul.
   *
   * Aplicația publicată în App Store trimite numele Mistral, compilate în
   * bundle. Maparea aici înseamnă că putem schimba providerul fără release și
   * fără ca userii să actualizeze ceva. Numele „mistral-*" devin astfel
   * etichete pentru ROLURI (chat / extracție / vision), nu pentru furnizor —
   * urâte, dar stabile. Se curăță la un release normal.
   *
   * Nesetat = DEFAULT_MODEL_MAP. `{}` = fără traducere.
   */
  modelMap: (() => {
    const raw = process.env.MODEL_MAP;
    if (!raw) return DEFAULT_MODEL_MAP;
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error('nu e obiect');
      }
      return parsed;
    } catch (e) {
      throw new Error(`MODEL_MAP nu e JSON valid: ${e instanceof Error ? e.message : e}`);
    }
  })(),

  /**
   * Modelul încercat o singură dată când cel cerut nu mai există sau nu întoarce text.
   * Citește și poze, deci ține loc oricărui rol. Gol = fără a doua încercare.
   */
  fallbackModel: process.env.FALLBACK_MODEL ?? 'mistral-small-latest',

  /**
   * Token partajat cu aplicația (header X-Dosar-Key). Obfuscare, NU securitate:
   * ajunge în bundle, deci poate fi extras. Rostul lui e să facă apelul trivial
   * („am găsit URL-ul, dau curl") să nu meargă. Dacă e gol, verificarea e oprită.
   */
  appToken: process.env.PROXY_APP_TOKEN ?? '',

  /**
   * Modele permise. Orice altceva e respins cu 403 — altfel cine extrage
   * URL-ul îți rulează mistral-large pe banii tăi.
   * Lista trebuie să corespundă cu BUILTIN_* din services/aiProvider.ts.
   */
  allowedModels: new Set(
    (process.env.ALLOWED_MODELS ?? 'mistral-small-latest,mistral-large-latest,pixtral-large-latest')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
  ),

  /**
   * `reasoning_effort` trimis providerului. Implicit `none`; gol = nu se trimite.
   *
   * De ce contează: modelele care gândesc (Gemini 3.x) consumă raționamentul
   * din ACELAȘI `max_tokens`. Aplicația publicată trimite 500-1500, crezând că
   * tot bugetul e pentru răspuns — măsurat, o extracție simplă cheltuie ~280
   * pe gândire, iar la prompturi OCR reale ar trunchia JSON-ul sau ar întoarce
   * răspuns gol (`finish_reason: length`, `completion_tokens: 0`).
   *
   * Cu `none`, gândirea e 0 și `max_tokens` redevine ce crede aplicația că e.
   * Dacă scade calitatea la extracție, `low` e treapta următoare.
   */
  reasoningEffort: process.env.UPSTREAM_REASONING_EFFORT ?? 'none',

  alwaysReasoning: ALWAYS_REASONING,

  /** Plafon dur pe max_tokens, indiferent ce cere clientul (fără locul pentru gândire). */
  maxTokensCap: num('MAX_TOKENS_CAP', 4000),

  /** Corp maxim acceptat. Cererile vision trimit imagini base64 → generos. */
  maxBodyBytes: num('MAX_BODY_BYTES', 12 * 1024 * 1024),

  /** Cereri/zi per device. Oglindește DAILY_AI_LIMIT din aplicație. */
  perDeviceDailyLimit: num('PER_DEVICE_DAILY_LIMIT', 10),

  /** Plafon global de cereri/zi pentru tot serviciul. Vezi limits.js. */
  globalDailyLimit: num('GLOBAL_DAILY_LIMIT', 5000),

  /** Timeout către Mistral. Vision e lent. */
  upstreamTimeoutMs: num('UPSTREAM_TIMEOUT_MS', 120_000),
};

export function assertConfigured() {
  if (!config.apiKey) {
    throw new Error('MISTRAL_API_KEY lipsește. Setează-l ca secret în Rapids.');
  }
}
