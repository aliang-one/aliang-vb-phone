package com.aliang.tls

import androidx.annotation.NonNull
import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.facebook.react.uimanager.ViewManager
import com.margelo.nitro.aliang.tls.AliangTlsPinnedOnLoad

/**
 * Android autolinking 入口:RN CLI 靠 *Package.kt 识别模块;static 块里
 * 调 nitrogen 生成的 OnLoad 把 C++ HybridObject 注册进 NitroModules。
 */
class AliangTlsPinnedPackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? = null

  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider = ReactModuleInfoProvider { HashMap() }

  override fun createViewManagers(@NonNull reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()

  companion object {
    init {
      AliangTlsPinnedOnLoad.initializeNative()
    }
  }
}
