package expo.modules.pdfrenderer

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Latura maximă a unei pagini randate: un PDF cu pagini uriașe nu trebuie să umple memoria. */
private const val MAX_SIDE_PX = 4096

/**
 * Perechea Android a `ios/PdfRenderer.swift`: același nume, aceleași funcții, aceeași
 * semnificație a lui `scale` (pixeli per punct PDF, 1/72 inch).
 */
class PdfRendererModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PdfRenderer")

    AsyncFunction("getPageCount") Coroutine { filePath: String ->
      withContext(Dispatchers.IO) { open(filePath) { it.pageCount } }
    }

    AsyncFunction("renderPage") Coroutine { filePath: String, pageIndex: Int, scale: Double ->
      withContext(Dispatchers.IO) {
        open(filePath) { pdf ->
          if (pageIndex !in 0 until pdf.pageCount) {
            throw CodedException("ERR_PDF_PAGE", "Pagina $pageIndex nu există", null)
          }
          pdf.openPage(pageIndex).use { page -> renderToJpeg(page, scale) }
        }
      }
    }
  }

  private fun renderToJpeg(page: PdfRenderer.Page, scale: Double): String {
    val limit = MAX_SIDE_PX.toDouble() / max(page.width, page.height)
    val factor = min(scale, limit)
    val bitmap = Bitmap.createBitmap(
      max(1, (page.width * factor).roundToInt()),
      max(1, (page.height * factor).roundToInt()),
      Bitmap.Config.ARGB_8888
    )
    try {
      // PDF-ul n-are fundal propriu, iar JPEG n-are transparență: fără alb, pagina iese neagră.
      bitmap.eraseColor(Color.WHITE)
      page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
      val out = File(cacheDir(), "pdf_page_${UUID.randomUUID()}.jpg")
      out.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it) }
      return Uri.fromFile(out).toString()
    } finally {
      bitmap.recycle()
    }
  }

  private fun cacheDir(): File =
    appContext.reactContext?.cacheDir ?: throw Exceptions.ReactContextLost()

  private fun <T> open(filePath: String, use: (PdfRenderer) -> T): T {
    val path = if (filePath.startsWith("file:")) Uri.parse(filePath).path else filePath
    val file = File(path ?: "")
    try {
      return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { descriptor ->
        PdfRenderer(descriptor).use(use)
      }
    } catch (e: CodedException) {
      throw e
    } catch (e: SecurityException) {
      throw CodedException("ERR_PDF_PASSWORD", "PDF-ul e protejat cu parolă", e)
    } catch (e: Exception) {
      throw CodedException("ERR_PDF_OPEN", "PDF-ul nu poate fi deschis", e)
    }
  }
}
