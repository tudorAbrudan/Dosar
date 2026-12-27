package expo.modules.devicecrypto

import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

private const val KEY_BYTES = 32
private const val IV_BYTES = 12
private const val TAG_BYTES = 16

/** AES-256-GCM și PBKDF2-HMAC-SHA256 din Android (`javax.crypto`), fără dependențe de Expo. */
object SystemCrypto {
  private val random = SecureRandom()

  fun seal(plain: ByteArray, key: ByteArray): ByteArray {
    val iv = ByteArray(IV_BYTES).also(random::nextBytes)
    return iv + cipher(Cipher.ENCRYPT_MODE, key, iv).doFinal(plain)
  }

  fun open(sealed: ByteArray, key: ByteArray, authenticated: ByteArray): ByteArray {
    require(sealed.size >= IV_BYTES + TAG_BYTES) { "Date criptate prea scurte" }
    val cipher = cipher(Cipher.DECRYPT_MODE, key, sealed.copyOf(IV_BYTES))
    if (authenticated.isNotEmpty()) cipher.updateAAD(authenticated)
    return cipher.doFinal(sealed, IV_BYTES, sealed.size - IV_BYTES)
  }

  /**
   * PBKDF2 (RFC 8018) pentru o cheie de 32 de octeți, adică exact un bloc SHA-256.
   * `SecretKeyFactory` nu are varianta cu SHA-256 sub Android 8 și primește parola ca text, nu ca octeți.
   */
  fun deriveKey(password: ByteArray, salt: ByteArray, iterations: Int): ByteArray {
    require(password.isNotEmpty() && salt.isNotEmpty() && iterations > 0) { "Parametri invalizi" }
    val mac = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(password, "HmacSHA256")) }
    mac.update(salt)
    var block = mac.doFinal(byteArrayOf(0, 0, 0, 1))
    val key = block.copyOf()
    repeat(iterations - 1) {
      block = mac.doFinal(block)
      for (i in key.indices) key[i] = (key[i].toInt() xor block[i].toInt()).toByte()
    }
    return key
  }

  private fun cipher(mode: Int, key: ByteArray, iv: ByteArray): Cipher {
    require(key.size == KEY_BYTES) { "Cheia AES trebuie să aibă 32 de octeți" }
    return Cipher.getInstance("AES/GCM/NoPadding").apply {
      init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BYTES * 8, iv))
    }
  }
}
