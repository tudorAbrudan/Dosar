import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';

import { AppState } from 'react-native';

import AppLockScreen from '@/components/AppLockScreen';

jest.mock('expo-symbols', () => ({ SymbolView: () => null }));

// Ecranul se demontează cât ceasul e încă fals: `StatusBar` anulează la demontare un `setImmediate`,
// iar unul fals dat ceasului real oprește toate `setImmediate` pe Node 20 (CI) și jest nu se mai închide.
afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

it('în pauză arată cât mai e de așteptat și nu primește alt PIN', async () => {
  jest.useFakeTimers();
  const onUnlockPin = jest
    .fn()
    .mockResolvedValueOnce({ ok: false, waitSeconds: 0 })
    .mockResolvedValue({ ok: false, waitSeconds: 61 });
  render(
    <AppLockScreen
      biometricAvailable={false}
      onUnlockBiometric={jest.fn()}
      onUnlockPin={onUnlockPin}
    />
  );
  const submit = async () => {
    fireEvent.changeText(screen.getByPlaceholderText('PIN'), '0000');
    await act(async () => void fireEvent.press(screen.getByText('Deschide')));
  };

  await submit();
  expect(screen.getByText('PIN incorect.')).toBeTruthy();
  await submit();
  expect(screen.getByText(/peste 1:01 min/)).toBeTruthy();
  expect(screen.getByPlaceholderText('PIN').props.editable).toBe(false);

  act(() => void jest.advanceTimersByTime(30_000));
  expect(screen.getByText(/peste 31 sec/)).toBeTruthy();
  act(() => void jest.advanceTimersByTime(31_000));
  expect(screen.queryByText(/Prea multe/)).toBeNull();
  expect(screen.getByPlaceholderText('PIN').props.editable).toBe(true);
});

it('anularea Face ID lasă câmpul de PIN; promptul revine doar după ieșirea din aplicație', async () => {
  jest.useFakeTimers();
  let change: (s: string) => void = () => undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_e, h) => {
    change = h as (s: string) => void;
    return { remove: jest.fn() } as never;
  });
  AppState.currentState = 'active';
  const onUnlockBiometric = jest.fn().mockResolvedValue(false);
  render(
    <AppLockScreen
      biometricAvailable
      onUnlockBiometric={onUnlockBiometric}
      onUnlockPin={jest.fn()}
    />
  );
  const go = async (...states: string[]) => {
    await act(async () => {
      states.forEach(s => change(s));
      jest.advanceTimersByTime(300);
    });
  };
  await go();
  expect(onUnlockBiometric).toHaveBeenCalledTimes(1);
  await go('inactive', 'active'); // promptul s-a deschis și a fost anulat
  expect(onUnlockBiometric).toHaveBeenCalledTimes(1);
  await go('inactive', 'background', 'active');
  expect(onUnlockBiometric).toHaveBeenCalledTimes(2);
});
