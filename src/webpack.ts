import type { WebpackPluginInstance } from 'unplugin';
import plugin, { type Options } from './unplugin.js';
export type { Options } from './unplugin.js';

// Annotated, so that the declaration file imports the type of the result
// instead of naming one it doesn't have (which made the plugin `any`).
const webpack: (options: Options) => WebpackPluginInstance = plugin.webpack;
export default webpack;
