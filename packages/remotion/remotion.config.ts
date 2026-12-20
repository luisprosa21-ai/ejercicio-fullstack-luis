import { Config } from '@remotion/cli/config';
import { webpackExtensionAlias } from './src/index.js';

Config.overrideWebpackConfig((config) => webpackExtensionAlias(config));
Config.setVideoImageFormat('jpeg');
