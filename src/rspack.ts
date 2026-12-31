import type { RspackPluginInstance } from 'unplugin';
import plugin, { type Options } from './unplugin.js';
export type { Options } from './unplugin.js';

// Annotated for the same reason as in webpack.ts.
const rspack: (options: Options) => RspackPluginInstance = plugin.rspack;
export default rspack;
