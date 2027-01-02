const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Two packages are native-only and break the web bundle: Stripe's SDK deep-imports
// React Native internals, and Daily's SDK pulls in react-native-webrtc. Both are
// replaced with web stand-ins; the native bundles are untouched.
const WEB_STANDINS = {
  '@stripe/stripe-react-native': 'src/lib/stripeWeb.js',
  '@daily-co/react-native-daily-js': 'src/lib/dailyWeb.js',
};

const defaultResolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const standin = platform === 'web' && WEB_STANDINS[moduleName];
  if (standin) {
    return { type: 'sourceFile', filePath: path.resolve(__dirname, standin) };
  }
  return defaultResolve
    ? defaultResolve(context, moduleName, platform)
    : context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
