package expo.modules.barcodereader

import android.net.Uri
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

/** Perechea Android a `ios/BarcodeReaderModule.swift`: același nume, aceeași funcție. */
class BarcodeReaderModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("BarcodeReader")

    AsyncFunction("readCodes") { uri: String, promise: Promise ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val file = if (uri.startsWith("file:")) Uri.parse(uri) else Uri.fromFile(File(uri))
      val image = try {
        InputImage.fromFilePath(context, file)
      } catch (e: Exception) {
        throw CodedException("ERR_BARCODE_IMAGE", "Imaginea nu poate fi citită", e)
      }
      val scanner = BarcodeScanning.getClient()
      scanner.process(image)
        .addOnSuccessListener { codes ->
          promise.resolve(
            codes.mapNotNull { code ->
              code.rawValue?.takeIf { it.isNotEmpty() }?.let {
                mapOf("isQr" to (code.format == Barcode.FORMAT_QR_CODE), "text" to it)
              }
            }
          )
        }
        .addOnFailureListener { e ->
          promise.reject(CodedException("ERR_BARCODE_SCAN", "Codurile nu pot fi citite", e))
        }
        .addOnCompleteListener { scanner.close() }
    }
  }
}
