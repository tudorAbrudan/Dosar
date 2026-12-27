/* eslint-disable @typescript-eslint/no-var-requires */
const { auditSource, audit } = require('../../scripts/platform-parity-audit.js') as {
  auditSource(file: string, source: string): { rule: string }[];
  audit(): unknown[];
};
const rules = (src: string, file = 'app/x.tsx') => auditSource(file, src).map(v => v.rule);

describe('platform-parity-audit', () => {
  it('codul de azi e curat', () => expect(audit()).toEqual([]));

  it.each([
    ['meniu cu 4 butoane', `Alert.alert('t', '', [{}, {}, {}, {}])`, 'ALERT'],
    ['meniu cu număr variabil', `Alert.alert('t', '', [...items, {}])`, 'ALERT'],
    ['modal fără Înapoi', `const a = <Modal visible />`, 'MODAL'],
    ['onDismiss', `const a = <Modal onRequestClose={f} onDismiss={g} />`, 'MODAL'],
    ['selector direct', `await DocumentPicker.getDocumentAsync({})`, 'PICKER'],
    ['Alert.prompt', `Alert.prompt('t')`, 'IOS-API'],
    ['ramură fără explicație', `if (Platform.OS === 'ios') start();`, 'BRANCH'],
    ['iCloud fără varianta Android', `const a = <Text>Salvat în iCloud</Text>`, 'TEXT'],
    ['text de iOS', `const a = <Text>Deschide cu Face ID</Text>`, 'TEXT'],
  ])('prinde: %s', (_n, src, rule) => expect(rules(src)).toContain(rule));

  it.each([
    ['alertă cu 3 butoane', `Alert.alert('t', '', [{}, {}, {}])`],
    [
      'ramură explicată',
      `// Android: sistemul face singur asta.\nif (Platform.OS === 'ios') start();`,
    ],
    ['text despre ambele', `const a = <Text>Merge pe iPhone și pe Android</Text>`],
  ])('acceptă: %s', (_n, src) => expect(rules(src)).toEqual([]));
});
