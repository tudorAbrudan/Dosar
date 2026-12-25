// Mocks globale pentru module native care nu rulează în Node.js/Jest

jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///test/Documents/',
  cacheDirectory: 'file:///test/Cache/',
  EncodingType: { Base64: 'base64', UTF8: 'utf8' },
  readAsStringAsync: jest.fn().mockResolvedValue(''),
  writeAsStringAsync: jest.fn().mockResolvedValue(undefined),
  deleteAsync: jest.fn().mockResolvedValue(undefined),
  copyAsync: jest.fn().mockResolvedValue(undefined),
  moveAsync: jest.fn().mockResolvedValue(undefined),
  makeDirectoryAsync: jest.fn().mockResolvedValue(undefined),
  getInfoAsync: jest.fn().mockResolvedValue({ exists: false, isDirectory: false }),
  readDirectoryAsync: jest.fn().mockResolvedValue([]),
  createDownloadResumable: jest.fn(() => ({
    downloadAsync: jest.fn().mockResolvedValue({ uri: 'file:///test/Documents/models/test.gguf' }),
    pauseAsync: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn().mockResolvedValue(null),
    setItem: jest.fn().mockResolvedValue(undefined),
    removeItem: jest.fn().mockResolvedValue(undefined),
    getAllKeys: jest.fn().mockResolvedValue([]),
    multiGet: jest.fn().mockResolvedValue([]),
    multiSet: jest.fn().mockResolvedValue(undefined),
    clear: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('expo-sqlite', () => ({
  openDatabaseSync: jest.fn(() => ({
    execSync: jest.fn(),
    runSync: jest.fn(),
    runAsync: jest.fn().mockResolvedValue({ lastInsertRowId: 1, changes: 1 }),
    getAllAsync: jest.fn().mockResolvedValue([]),
    getFirstAsync: jest.fn().mockResolvedValue(null),
  })),
}));

// requireNativeModule returnează un obiect gol — nu aruncă
// Astfel smoke testele verifică că CODUL NOSTRU gestionează corect absența modulului nativ,
// nu că Expo aruncă excepție (asta e problema pe care am avut-o în build 10)
// API-ul cu `File` / `FileHandle` (services/zipFile.ts). Testele de ZIP îl înlocuiesc cu
// `__tests__/helpers/memoryFs.ts`.
jest.mock('expo-file-system', () => ({
  File: class {
    exists = false;
    size = 0;
  },
}));

jest.mock('expo-modules-core', () => ({
  requireNativeModule: jest.fn(() => ({})),
  requireOptionalNativeModule: jest.fn(() => null),
  requireNativeViewManager: jest.fn(() => () => null),
  NativeModulesProxy: {},
  EventEmitter: jest.fn().mockImplementation(() => ({
    addListener: jest.fn(),
    removeAllListeners: jest.fn(),
  })),
}));

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn().mockResolvedValue(true),
  getStringAsync: jest.fn().mockResolvedValue(''),
  hasStringAsync: jest.fn().mockResolvedValue(false),
}));

jest.mock('expo-crypto', () => ({
  digestStringAsync: jest.fn().mockResolvedValue('mock-hash'),
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  CryptoEncoding: { HEX: 'hex' },
  randomUUID: jest.fn(() => 'mock-uuid'),
  getRandomBytesAsync: jest.fn().mockResolvedValue(new Uint8Array(16)),
}));

jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(() => Promise.resolve({ canceled: true, assets: null })),
  requestMediaLibraryPermissionsAsync: jest.fn(() =>
    Promise.resolve({ granted: true, status: 'granted' })
  ),
  getMediaLibraryPermissionsAsync: jest.fn(() =>
    Promise.resolve({ granted: true, status: 'granted' })
  ),
}));
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default
);
jest.mock('expo-sharing', () => ({
  isAvailableAsync: jest.fn().mockResolvedValue(false),
  shareAsync: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@react-native-ml-kit/text-recognition', () => ({
  default: {
    recognize: jest.fn().mockResolvedValue({ blocks: [] }),
  },
}));

jest.mock('expo-notifications', () => ({
  requestPermissionsAsync: jest.fn().mockResolvedValue({ granted: false }),
  scheduleNotificationAsync: jest.fn().mockResolvedValue('mock-id'),
  cancelAllScheduledNotificationsAsync: jest.fn().mockResolvedValue(undefined),
  getAllScheduledNotificationsAsync: jest.fn().mockResolvedValue([]),
  setNotificationHandler: jest.fn(),
  AndroidImportance: { MAX: 5 },
}));

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn().mockResolvedValue(null),
  setItemAsync: jest.fn().mockResolvedValue(undefined),
  deleteItemAsync: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('expo-calendar', () => ({
  requestCalendarPermissionsAsync: jest.fn().mockResolvedValue({ granted: false }),
  createEventAsync: jest.fn().mockResolvedValue('mock-event-id'),
  getDefaultCalendarAsync: jest.fn().mockResolvedValue({ id: 'mock-cal' }),
}));

jest.mock('expo-local-authentication', () => ({
  authenticateAsync: jest.fn().mockResolvedValue({ success: false }),
  hasHardwareAsync: jest.fn().mockResolvedValue(false),
  isEnrolledAsync: jest.fn().mockResolvedValue(false),
}));

// @expo/vector-icons folosește Platform.OS prin createIconSet → undefined în jest-expo
jest.mock('@expo/vector-icons', () => {
  const React = require('react');
  const { Text } = require('react-native');
  const makeIcon = (set: string) => {
    // eslint-disable-next-line react/display-name
    return ({ name, accessibilityLabel }: { name?: string; accessibilityLabel?: string }) =>
      React.createElement(
        Text,
        { accessibilityLabel: accessibilityLabel ?? `${set}-${name}` },
        name
      );
  };
  return {
    Ionicons: makeIcon('ion'),
    MaterialIcons: makeIcon('mat'),
    MaterialCommunityIcons: makeIcon('mc'),
    FontAwesome: makeIcon('fa'),
    FontAwesome5: makeIcon('fa5'),
    Feather: makeIcon('feather'),
    AntDesign: makeIcon('ant'),
    Entypo: makeIcon('entypo'),
    Octicons: makeIcon('oct'),
    SimpleLineIcons: makeIcon('sl'),
    EvilIcons: makeIcon('evil'),
    Foundation: makeIcon('found'),
    Zocial: makeIcon('zoc'),
  };
});

jest.mock('expo-device', () => ({
  // iPhone 14 Pro (6GB marketed) — NSProcessInfo.physicalMemory reports ~5.9B bytes after kernel overhead
  totalMemory: 5905580032,
  modelName: 'iPhone 14 Pro',
}));

jest.mock('llama.rn', () => ({
  initLlama: jest.fn().mockResolvedValue({
    completion: jest.fn().mockResolvedValue({ text: 'răspuns mock' }),
    release: jest.fn().mockResolvedValue(undefined),
  }),
}));
