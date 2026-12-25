package expo.modules.perspectivecrop

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.net.Uri
import androidx.exifinterface.media.ExifInterface
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.roundToInt

class PointRecord : Record {
  @Field val x: Double = 0.0
  @Field val y: Double = 0.0
}

class CornersRecord : Record {
  @Field val topLeft: PointRecord = PointRecord()
  @Field val topRight: PointRecord = PointRecord()
  @Field val bottomRight: PointRecord = PointRecord()
  @Field val bottomLeft: PointRecord = PointRecord()
}

class CropOptions : Record {
  @Field val uri: String = ""
  @Field val corners: CornersRecord = CornersRecord()
  @Field val quality: Int = 95

  /** Dimensiunile față de care sunt date colțurile (`Image.getSize`); 0 = pixelii imaginii. */
  @Field val imageWidth: Double = 0.0
  @Field val imageHeight: Double = 0.0
}

/**
 * Perechea Android a `ios/ExpoPerspectiveCropModule.swift`: același nume, aceleași funcții,
 * colțuri în pixeli cu originea sus-stânga, după aplicarea orientării EXIF.
 */
class PerspectiveCropModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ExpoPerspectiveCrop")

    AsyncFunction("cropPerspective") Coroutine { options: CropOptions ->
      withContext(Dispatchers.Default) { crop(options) }
    }

    // Android n-are un echivalent de sistem pentru VNDetectDocumentSegmentationRequest.
    // „Nimic detectat" e un răspuns valid al API-ului: ecranul pornește de la colțurile
    // implicite. Detecția automată există în „Scanează document" (scanerul Google).
    AsyncFunction("detectCorners") { _: String ->
      mapOf("corners" to null, "confidence" to 0.0)
    }
  }

  private fun crop(options: CropOptions): Map<String, Any> {
    val path = pathOf(options.uri)
    val source = loadUpright(path)
    try {
      val scaleX = if (options.imageWidth > 0) source.width / options.imageWidth else 1.0
      val scaleY = if (options.imageHeight > 0) source.height / options.imageHeight else 1.0
      val c = options.corners
      val quad = listOf(c.topLeft, c.topRight, c.bottomRight, c.bottomLeft)
        .flatMap { listOf((it.x * scaleX).toFloat(), (it.y * scaleY).toFloat()) }
        .toFloatArray()

      fun side(a: Int, b: Int) =
        hypot((quad[a * 2] - quad[b * 2]).toDouble(), (quad[a * 2 + 1] - quad[b * 2 + 1]).toDouble())
      val width = max(side(0, 1), side(3, 2)).roundToInt()
      val height = max(side(0, 3), side(1, 2)).roundToInt()
      if (width < 1 || height < 1) {
        throw CodedException("ERR_CROP_CORNERS", "Colțurile alese nu formează un document", null)
      }

      val target = floatArrayOf(
        0f, 0f, width.toFloat(), 0f, width.toFloat(), height.toFloat(), 0f, height.toFloat()
      )
      val matrix = Matrix()
      if (!matrix.setPolyToPoly(quad, 0, target, 0, 4)) {
        throw CodedException("ERR_CROP_CORNERS", "Colțurile alese nu formează un document", null)
      }

      val output = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
      try {
        val canvas = Canvas(output)
        canvas.drawColor(Color.WHITE)
        canvas.drawBitmap(source, matrix, Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG))
        val cacheDir = appContext.reactContext?.cacheDir ?: throw Exceptions.ReactContextLost()
        val file = File(cacheDir, "crop_${UUID.randomUUID()}.jpg")
        file.outputStream().use {
          output.compress(Bitmap.CompressFormat.JPEG, options.quality.coerceIn(1, 100), it)
        }
        return mapOf("uri" to Uri.fromFile(file).toString(), "width" to width, "height" to height)
      } finally {
        output.recycle()
      }
    } finally {
      source.recycle()
    }
  }

  private fun pathOf(uri: String): String =
    (if (uri.startsWith("file:")) Uri.parse(uri).path else uri)?.takeIf { it.isNotEmpty() }
      ?: throw CodedException("ERR_CROP_READ", "Imaginea lipsește", null)

  /** Imaginea cu orientarea EXIF aplicată, cum o vede și ecranul de decupare. */
  private fun loadUpright(path: String): Bitmap {
    val bitmap = BitmapFactory.decodeFile(path)
      ?: throw CodedException("ERR_CROP_READ", "Nu s-a putut citi imaginea", null)
    val matrix = Matrix()
    when (
      ExifInterface(path).getAttributeInt(
        ExifInterface.TAG_ORIENTATION,
        ExifInterface.ORIENTATION_NORMAL
      )
    ) {
      ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
      ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
      ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
      ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
      ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
      ExifInterface.ORIENTATION_TRANSPOSE -> {
        matrix.postRotate(90f)
        matrix.postScale(-1f, 1f)
      }
      ExifInterface.ORIENTATION_TRANSVERSE -> {
        matrix.postRotate(270f)
        matrix.postScale(-1f, 1f)
      }
      else -> return bitmap
    }
    val upright = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
    if (upright !== bitmap) bitmap.recycle()
    return upright
  }
}
