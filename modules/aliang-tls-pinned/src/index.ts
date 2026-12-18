import type { TlsPinnedClient } from './specs/TlsPinnedClient.nitro'

export type { TlsPinnedClient } from './specs/TlsPinnedClient.nitro'

/** 原生模块是否可用——RN 侧没有 TurboModule 时(iOS 模块未编译进 app、
 *  或 Jest)返回 null,调用方据此回落 COS。
 *
 *  惰性 require:顶层 import 'react-native-nitro-modules' 会在 Jest 里一加载
 *  就触发 TurboModuleRegistry.getEnforcing('NitroModules') 抛 Invariant——
 *  任何间接 import 本模块的 store/slice 测试套件都会挂掉。只在函数体里碰。 */
export function getTlsPinnedClient(): TlsPinnedClient | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { NitroModules } = require('react-native-nitro-modules') as typeof import('react-native-nitro-modules');
    return NitroModules.createHybridObject<TlsPinnedClient>('TlsPinnedClient');
  } catch {
    return null;
  }
}
