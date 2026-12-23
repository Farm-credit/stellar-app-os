/* eslint-disable @typescript-eslint/no-require-imports */
const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);
const sharedDirectory = path.resolve(__dirname, '../lib/gamification');
const roots = [config.projectRoot, ...(config.watchFolders ?? [])];
const isWithin = (root, target) => {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

// Also support starting the app independently of a workspace configuration.
if (!roots.some((root) => isWithin(root, sharedDirectory))) {
  config.watchFolders = [...(config.watchFolders ?? []), sharedDirectory];
}

module.exports = config;
