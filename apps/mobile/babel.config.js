module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    // Reanimated's worklet plugin has to be last in the list.
    plugins: ['react-native-worklets/plugin'],
  };
};
