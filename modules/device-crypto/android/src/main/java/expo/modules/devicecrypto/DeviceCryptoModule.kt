package expo.modules.devicecrypto

import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Perechea Android a `ios/DeviceCryptoModule.swift`: aceleași funcții, același format
 * (`iv (12) || text criptat || tag (16)`), ca un backup sau un pachet să se deschidă pe orice telefon.
 */
class DeviceCryptoModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("DeviceCrypto")

    Function("seal") { plain: ByteArray, key: ByteArray ->
      guarded("Criptarea a eșuat") { SystemCrypto.seal(plain, key) }
    }

    Function("open") { sealed: ByteArray, key: ByteArray, authenticated: ByteArray ->
      guarded("Cheie greșită sau date corupte") { SystemCrypto.open(sealed, key, authenticated) }
    }

    AsyncFunction("deriveKey") { password: ByteArray, salt: ByteArray, iterations: Int ->
      guarded("Cheia nu a putut fi derivată") { SystemCrypto.deriveKey(password, salt, iterations) }
    }
  }

  private fun guarded(message: String, run: () -> ByteArray): ByteArray =
    try {
      run()
    } catch (e: Exception) {
      throw CodedException("ERR_DEVICE_CRYPTO", message, e)
    }
}
