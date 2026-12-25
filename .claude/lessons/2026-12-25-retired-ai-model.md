---
date: 2026-12-25
tags: [ai, mistral, proxy, model, errors, byok, regression]
trigger: nume de model AI în cod, mesaje de eroare AI, „Dosar AI nu mai merge”
---

# „Nu mai e credit” era de fapt un model retras

## Problemă
Dosar AI părea fără credit pentru toți, de dimineață. În loguri: 3 cereri în toată ziua.

## Cauză
- Mistral a retras `pixtral-large-latest` → fiecare poză primea 400 `invalid_model`.
- `mistral-large-latest` a trecut la un model care „gândește” mereu: `content` a devenit o
  listă, iar `max_tokens` se consuma pe gânduri. Status 200, răspuns inutilizabil.
- Aplicația alegea titlul „Limită AI atinsă” căutând „limita” în text, iar textul conținea
  „ne**limita**te”. Orice defecțiune părea lipsă de credit.

## Regulă
- Un alias `-latest` se poate schimba sau dispărea fără release-ul nostru. Orice model cerut
  are o rezervă: `ai-proxy/upstream.js` pe server, `isModelRefusal` în aplicație.
- `content` se citește prin `readAiAnswer` / `answerText`, niciodată direct.
- Tipul erorii se decide din status (`isAiLimitError`), nu din cuvintele mesajului.
- O problemă a noastră nu se prezintă userului ca limită sau cheie greșită.
- Întâi logurile: `danube rapids logs dosar-ai-proxy --since 24h --container user-container`.
- Înlocuitorul se verifică și el în tabelul de retrageri (docs.mistral.ai/models), apoi se compară pe
  poze slabe cu prompturile aplicației. `reasoning_effort` acceptat diferă de la model la model.
- După `danube rapids deploy`, revizia veche mai servește ~1 minut: testul se face abia când cea nouă
  e `active (current)`.
