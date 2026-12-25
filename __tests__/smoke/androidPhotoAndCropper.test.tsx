/* eslint-disable @typescript-eslint/no-var-requires */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Image, Platform, Share } from 'react-native';

import { FullscreenPhotoModal } from '@/components/document/FullscreenPhotoModal';
import { awaitCropper } from '@/services/cropperBridge';
import { isExternalActivityRunning, shareText } from '@/services/pickers';
import CropperScreen from '@/app/cropper';

jest.mock('expo-screen-orientation', () => ({
  OrientationLock: { PORTRAIT_UP: 1 },
  lockAsync: jest.fn(),
  unlockAsync: jest.fn(),
}));
jest.mock('react-native-webview', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: (p: object) => <View testID="web" {...p} /> };
});
const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  router: { back: () => mockBack(), push: jest.fn() },
  useLocalSearchParams: () => ({ uri: 'file:///a.jpg', requestId: 'r1' }),
}));
jest.mock('@/modules/expo-perspective-crop/src', () => ({
  detectCorners: jest.fn(() => new Promise(() => undefined)),
  cropPerspective: jest.fn(),
}));

describe('Android', () => {
  const original = Platform.OS;
  beforeAll(() => void (Platform.OS = 'android'));
  afterAll(() => void (Platform.OS = original));

  it('pozele se pot glisa; doar mărirea sau două degete opresc lista', () => {
    render(
      <FullscreenPhotoModal
        photos={[{ uri: 'file:///1.jpg' }, { uri: 'file:///2.jpg' }]}
        initialIndex={0}
        onClose={jest.fn()}
      />
    );
    const { FlatList } = require('react-native');
    const canSwipe = () => screen.UNSAFE_getByType(FlatList).props.scrollEnabled as boolean;
    const web = () => screen.getAllByTestId('web')[0];
    const zoom = (scale: string) => fireEvent(web(), 'message', { nativeEvent: { data: scale } });
    const touch = (event: string, fingers: number) =>
      fireEvent(web(), event, { nativeEvent: { touches: Array(fingers).fill({}) } });

    expect([canSwipe(), web().props.nestedScrollEnabled]).toEqual([true, false]);
    touch('touchStart', 2);
    expect(canSwipe()).toBe(false);
    touch('touchEnd', 0);
    expect(canSwipe()).toBe(true);
    zoom('2.5');
    expect([canSwipe(), web().props.nestedScrollEnabled]).toEqual([false, true]);
    zoom('1');
    expect([canSwipe(), web().props.nestedScrollEnabled]).toEqual([true, false]);
  });

  it('trimiterea unui text nu blochează aplicația', async () => {
    jest.useFakeTimers();
    jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    await shareText({ message: 'x' });
    expect(isExternalActivityRunning()).toBe(true);
    act(() => void jest.advanceTimersByTime(1000));
    expect(isExternalActivityRunning()).toBe(false);
    jest.useRealTimers();
  });
});

it('„Înapoi” din sistem în decupare = anulare, fără încă un pas înapoi', async () => {
  jest.spyOn(Image, 'getSize').mockImplementation(() => undefined as never);
  const result = awaitCropper('r1');
  const { unmount } = render(<CropperScreen />);
  unmount();
  await expect(result).resolves.toBeNull();
  expect(mockBack).not.toHaveBeenCalled();
});
