import CoreGraphics
import Foundation
import ImageIO
import Vision

struct ScannedCode {
  let isQr: Bool
  let text: String
}

/// Fără UIKit și Expo, ca să poată fi verificat și din linia de comandă.
enum BarcodeScanner {
  static func read(_ url: URL) throws -> [ScannedCode] {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
    else {
      throw NSError(
        domain: "BarcodeReader", code: 1,
        userInfo: [NSLocalizedDescriptionKey: "Imaginea nu poate fi citită"])
    }
    // Codurile se citesc în orice poziție, deci orientarea din EXIF nu contează.
    let handler = VNImageRequestHandler(cgImage: image, options: [:])
    var request = VNDetectBarcodesRequest()
    do {
      try handler.perform([request])
    } catch {
      // Detectorul nou cere un context de inferență, care poate lipsi (mereu în simulator); cel clasic nu.
      request = VNDetectBarcodesRequest()
      request.revision = VNDetectBarcodesRequestRevision1
      try handler.perform([request])
    }
    return (request.results ?? []).compactMap { code in
      guard let text = code.payloadStringValue, !text.isEmpty else { return nil }
      return ScannedCode(isQr: code.symbology == .qr, text: text)
    }
  }
}
