import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert } from 'react-native';
import { router } from 'expo-router';

import { showAiErrorAlert } from '@/services/aiErrorAlert';
import {
  AiRequestError,
  DAILY_AI_LIMIT,
  describeAiAnswerer,
  isOwnKeyDefaultModel,
  readAiAnswer,
  sendAiRequest,
  sendAiRequestWithImage,
} from '@/services/aiProvider';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/services/localModel', () => ({ disposeLocalModel: jest.fn(async () => undefined) }));
// Citite la încărcarea modulului, deci înaintea importurilor (jest ridică mock-urile).
jest.mock('expo-secure-store', () => {
  process.env.EXPO_PUBLIC_DOSAR_AI_URL = 'https://proxy.test/v1';
  process.env.EXPO_PUBLIC_DOSAR_AI_TOKEN = 'token';
  return { getItemAsync: jest.fn(async () => null) };
});

const store = new Map<string, string>();
const fetchMock = jest.fn();
const reply = (status: number, body: unknown) => ({
  ok: status === 200,
  status,
  text: async () => JSON.stringify(body),
  json: async () => body,
});
const text = (content: unknown) => reply(200, { choices: [{ message: { content } }] });
const RETIRED = reply(400, { message: 'Invalid model: pixtral-large-latest', code: '1500' });
const models = () => fetchMock.mock.calls.map(c => JSON.parse(c[1].body).model);
const used = () => [...store].filter(([k]) => k.startsWith('ai_daily_usage_')).map(([, v]) => v);

beforeEach(() => {
  store.clear();
  fetchMock.mockReset();
  global.fetch = fetchMock;
  jest.mocked(AsyncStorage.getItem).mockImplementation(async k => store.get(k) ?? null);
  jest.mocked(AsyncStorage.setItem).mockImplementation(async (k, v) => void store.set(k, v));
});

describe('un model retras de Mistral (2026-12-25)', () => {
  it('poza se trimite din nou pe modelul mic și cererea reușește', async () => {
    fetchMock.mockResolvedValueOnce(RETIRED).mockResolvedValueOnce(text('{"type":"talon"}'));
    await expect(sendAiRequestWithImage('s', 'u', 'AAAA')).resolves.toBe('{"type":"talon"}');
    expect(models()).toEqual(['pixtral-large-latest', 'mistral-small-latest']);
    expect(used()).toEqual(['1']);
  });

  it('dacă pică și a doua, eroarea nu consumă din cele 10 și nu se mai încearcă', async () => {
    fetchMock.mockResolvedValue(RETIRED);
    await expect(sendAiRequestWithImage('s', 'u', 'AAAA')).rejects.toBeInstanceOf(AiRequestError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(used()).toEqual([]);
  });

  it('o limită sau un server căzut nu se reîncearcă', async () => {
    fetchMock.mockResolvedValue(reply(429, { message: 'model limit' }));
    await expect(sendAiRequestWithImage('s', 'u', 'AAAA')).rejects.toMatchObject({ status: 429 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

it('textul merge pe modelul care răspunde fără „gânduri”', async () => {
  fetchMock.mockResolvedValue(text('ok'));
  await sendAiRequest([{ role: 'user', content: 'x' }]);
  expect(models()).toEqual(['mistral-small-latest']);
});

it('din răspunsul unui model care gândește rămâne doar textul', async () => {
  const thinking = { type: 'thinking', thinking: [{ type: 'text', text: 'hmm' }] };
  const answer = (content: unknown) => readAiAnswer({ choices: [{ message: { content } }] });
  expect(answer([thinking, { type: 'text', text: '{"a":1}' }])).toBe('{"a":1}');
  expect(answer([thinking])).toBe('');
  fetchMock.mockResolvedValue(text([thinking]));
  await expect(sendAiRequest([{ role: 'user', content: 'x' }])).rejects.toThrow('Răspuns gol');
});

describe('îndemnul spre cheia proprie', () => {
  const setUsed = (n: number) =>
    store.set(`ai_daily_usage_${new Date().toISOString().slice(0, 10)}`, String(n));

  it('apare în chat când mai sunt cel mult 3 cereri', async () => {
    setUsed(DAILY_AI_LIMIT - 4);
    expect((await describeAiAnswerer()).suggestOwnKey).toBe(false);
    setUsed(DAILY_AI_LIMIT - 3);
    expect((await describeAiAnswerer()).suggestOwnKey).toBe(true);
  });

  it('alerta duce direct la formularul cheii, cu titlul potrivit', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    showAiErrorAlert(new AiRequestError(400, 'x', true));
    const [title, body, buttons] = alert.mock.calls[0];
    expect(title).toBe('AI nu a putut analiza documentul');
    expect(body).not.toContain('http');
    buttons?.[0].onPress?.();
    expect(router.push).toHaveBeenCalledWith('/(tabs)/setari?openAi=cheie');

    setUsed(DAILY_AI_LIMIT);
    await sendAiRequest([{ role: 'user', content: 'x' }]).catch(e => showAiErrorAlert(e));
    expect(alert.mock.calls[1][0]).toBe('Limita de azi e atinsă');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('modelul precompletat e recunoscut ca citind poze', () => {
    expect(isOwnKeyDefaultModel('https://api.mistral.ai/v1/', ' mistral-small-latest')).toBe(true);
    expect(isOwnKeyDefaultModel('https://api.openai.com/v1', 'mistral-small-latest')).toBe(false);
  });
});
