const { withDangerousMod } = require('@expo/config-plugins');

const { patchShareIntentPrivacy } = require('../scripts/patch-share-intent-privacy');

/**
 * Ensures expo-share-intent's Android native module never logs receipt filenames
 * during Expo prebuild / native Android builds.
 */
function withShareIntentPrivacy(config) {
  return withDangerousMod(config, [
    'android',
    async (modConfig) => {
      patchShareIntentPrivacy(modConfig.modRequest.projectRoot);
      return modConfig;
    },
  ]);
}

module.exports = withShareIntentPrivacy;
