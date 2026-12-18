#include <jni.h>

// Nitro HybridObject 通过 nitrogen 生成的 OnLoad 注册到 NitroModules,
// 此 adapter 只需存在以满足 RN 的 codegen 约定。
JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM* vm, void*) {
  return JNI_VERSION_1_6;
}
