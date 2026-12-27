/**
 * Config plugin: culoarea de accent a temei Android.
 *
 * Butoanele din `Alert.alert`, cursorul din câmpuri și selecția de text sunt desenate de
 * sistem cu `colorAccent`; fără ea apar turcoaz, culoarea implicită AppCompat.
 */
const {
  AndroidConfig,
  withAndroidColors,
  withAndroidColorsNight,
  withAndroidStyles,
} = require('expo/config-plugins');

const { assignColorValue } = AndroidConfig.Colors;
const { assignStylesValue, getAppThemeGroup } = AndroidConfig.Styles;

module.exports = function withAndroidTheme(config, { accent, accentNight }) {
  config = withAndroidColors(config, cfg => {
    cfg.modResults = assignColorValue(cfg.modResults, { name: 'colorAccent', value: accent });
    return cfg;
  });
  config = withAndroidColorsNight(config, cfg => {
    cfg.modResults = assignColorValue(cfg.modResults, { name: 'colorAccent', value: accentNight });
    return cfg;
  });
  return withAndroidStyles(config, cfg => {
    cfg.modResults = assignStylesValue(cfg.modResults, {
      add: true,
      parent: getAppThemeGroup(),
      name: 'colorAccent',
      value: '@color/colorAccent',
    });
    return cfg;
  });
};
