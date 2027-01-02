import appJson from '../../app.json';

const appConfig = appJson as typeof appJson & {
  expo: typeof appJson.expo & {
    android: typeof appJson.expo.android & {
      blockedPermissions?: string[];
    };
  };
};

describe('Android permissions', () => {
  it('blocks unused permissions and preserves the image share filter', () => {
    expect(appConfig.expo.android.blockedPermissions).toEqual(
      expect.arrayContaining([
        'android.permission.SYSTEM_ALERT_WINDOW',
        'android.permission.READ_EXTERNAL_STORAGE',
        'android.permission.WRITE_EXTERNAL_STORAGE',
      ])
    );

    expect(
      appConfig.expo.plugins.find(
        (plugin) => Array.isArray(plugin) && plugin[0] === 'expo-share-intent'
      )
    ).toEqual([
      'expo-share-intent',
      expect.objectContaining({ androidIntentFilters: ['image/*'] }),
    ]);
  });
});
