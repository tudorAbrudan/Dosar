/**
 * Config plugin: cheia cu care se semnează versiunea Android pentru Google Play.
 *
 * Cheia și parolele stau în afara repo-ului (public), în `~/.gradle/gradle.properties`:
 *   DOSAR_UPLOAD_STORE_FILE=/cale/dosar-upload.jks
 *   DOSAR_UPLOAD_STORE_PASSWORD=…
 *   DOSAR_UPLOAD_KEY_ALIAS=dosar
 *   DOSAR_UPLOAD_KEY_PASSWORD=…
 * Fără ele (CI, alt calculator) build-ul se semnează cu cheia de test: bun de probat pe telefon,
 * refuzat de Google Play.
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const RELEASE_CONFIG = `        release {
            if (project.hasProperty('DOSAR_UPLOAD_STORE_FILE')) {
                storeFile file(DOSAR_UPLOAD_STORE_FILE)
                storePassword DOSAR_UPLOAD_STORE_PASSWORD
                keyAlias DOSAR_UPLOAD_KEY_ALIAS
                keyPassword DOSAR_UPLOAD_KEY_PASSWORD
            }
        }
`;
const DEBUG_SIGNING = 'signingConfig signingConfigs.debug';
const RELEASE_SIGNING =
  "signingConfig project.hasProperty('DOSAR_UPLOAD_STORE_FILE') ? signingConfigs.release : signingConfigs.debug";

function addReleaseSigning(gradle) {
  if (gradle.includes('DOSAR_UPLOAD_STORE_FILE')) return gradle;
  const withConfig = gradle.replace(/( {4}signingConfigs \{\n)/, `$1${RELEASE_CONFIG}`);
  const release = withConfig.indexOf('        release {', withConfig.indexOf('    buildTypes {'));
  const at = withConfig.indexOf(DEBUG_SIGNING, release);
  // Un șablon Expo schimbat ar lăsa versiunea de magazin semnată cu cheia de test.
  if (withConfig === gradle || release < 0 || at < 0) {
    throw new Error(
      'with-android-signing: android/app/build.gradle are altă formă decât cea știută'
    );
  }
  return withConfig.slice(0, at) + RELEASE_SIGNING + withConfig.slice(at + DEBUG_SIGNING.length);
}

module.exports = function withAndroidSigning(config) {
  return withAppBuildGradle(config, cfg => {
    cfg.modResults.contents = addReleaseSigning(cfg.modResults.contents);
    return cfg;
  });
};
module.exports.addReleaseSigning = addReleaseSigning;
