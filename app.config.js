const appJson = require('./app.json');

module.exports = ({ config }) => {
  const expoConfig = config || appJson.expo;
  return {
    ...expoConfig,
    android: {
      ...expoConfig.android,
      googleServicesFile:
        process.env.GOOGLE_SERVICES_JSON || './google-services.json',
    },
    extra: {
      ...expoConfig.extra,
      alertApiBaseUrl: process.env.EXPO_PUBLIC_ALERT_API_URL || expoConfig.extra?.alertApiBaseUrl,
    },
  };
};
