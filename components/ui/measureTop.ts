import { Platform, type View } from 'react-native';

/**
 * Marginea de sus și înălțimea unei vederi, în aceleași coordonate ca tastatura
 * (`endCoordinates.screenY`) și ca atingerile (`pageY`).
 *
 * Pe Android `measureInWindow` scade bara de stare, dar tastatura și atingerile nu: butonul
 * „Salvează” rămânea sub tastatură cu exact cât are bara (52 dp). `measure().pageY` e
 * raportat la fereastră, iar într-un `<Modal>` la fereastra lui.
 */
export function measureTop(view: View | null, done: (top: number, height: number) => void): void {
  if (Platform.OS === 'android') {
    view?.measure((_x, _y, _w, height, _pageX, pageY) => done(pageY, height));
  } else {
    view?.measureInWindow((_x, y, _w, height) => done(y, height));
  }
}
