import CommonCrypto
import CryptoKit
import ExpoModulesCore

/// Criptarea datelor din Dosar, făcută cu ce oferă iOS.
///
/// Formatul `iv (12) || text criptat || tag (16)` e cel din backup-urile și pachetele existente.
public class DeviceCryptoModule: Module {
  public func definition() -> ModuleDefinition {
    Name("DeviceCrypto")

    Function("seal") { (plain: Data, key: Data) throws -> Data in
      let box = try AES.GCM.seal(plain, using: try aesKey(key))
      guard let combined = box.combined else {
        throw DeviceCryptoException("Criptarea a eșuat")
      }
      return combined
    }

    Function("open") { (sealed: Data, key: Data, authenticated: Data) throws -> Data in
      do {
        let box = try AES.GCM.SealedBox(combined: sealed)
        return try AES.GCM.open(box, using: try aesKey(key), authenticating: authenticated)
      } catch {
        throw DeviceCryptoException("Cheie greșită sau date corupte")
      }
    }

    AsyncFunction("deriveKey") { (password: Data, salt: Data, iterations: Int) throws -> Data in
      guard !password.isEmpty, !salt.isEmpty, iterations > 0, iterations <= Int(UInt32.max) else {
        throw DeviceCryptoException("Parametri invalizi pentru parolă")
      }
      var key = Data(count: kCCKeySizeAES256)
      let status = key.withUnsafeMutableBytes { keyBytes in
        password.withUnsafeBytes { passwordBytes in
          salt.withUnsafeBytes { saltBytes in
            CCKeyDerivationPBKDF(
              CCPBKDFAlgorithm(kCCPBKDF2),
              passwordBytes.bindMemory(to: CChar.self).baseAddress, password.count,
              saltBytes.bindMemory(to: UInt8.self).baseAddress, salt.count,
              CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
              UInt32(iterations),
              keyBytes.bindMemory(to: UInt8.self).baseAddress, kCCKeySizeAES256
            )
          }
        }
      }
      guard status == kCCSuccess else {
        throw DeviceCryptoException("Cheia nu a putut fi derivată")
      }
      return key
    }
  }
}

private func aesKey(_ bytes: Data) throws -> SymmetricKey {
  guard bytes.count == kCCKeySizeAES256 else {
    throw DeviceCryptoException("Cheia AES trebuie să aibă 32 de octeți")
  }
  return SymmetricKey(data: bytes)
}

private final class DeviceCryptoException: GenericException<String>, @unchecked Sendable {
  override var reason: String { param }
}
