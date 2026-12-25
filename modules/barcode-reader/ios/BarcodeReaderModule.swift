import ExpoModulesCore

public class BarcodeReaderModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BarcodeReader")

    AsyncFunction("readCodes") { (uri: String) -> [[String: Any]] in
      let url = uri.hasPrefix("file:") ? URL(string: uri) : URL(fileURLWithPath: uri)
      guard let url else {
        throw NSError(
          domain: "BarcodeReader", code: 2,
          userInfo: [NSLocalizedDescriptionKey: "Cale nevalidă"])
      }
      return try BarcodeScanner.read(url).map { ["isQr": $0.isQr, "text": $0.text] }
    }
  }
}
