package expo.modules.googledriveauth

import android.app.Activity
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.ClearTokenRequest
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.common.api.Scope
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val CONSENT_REQUEST = 7301

/** Doar fișierele create de Dosar; restul Drive-ului rămâne invizibil pentru aplicație. */
private const val DRIVE_FILE = "https://www.googleapis.com/auth/drive.file"

/**
 * Accesul la Google Drive prin serviciile Google ale telefonului. Aplicația e recunoscută după
 * numele pachetului și cheia de semnare (clientul OAuth „Android” din Google Cloud), deci
 * nu există nicio cheie sau ID în cod.
 */
class GoogleDriveAuthModule : Module() {
  private var consent: Promise? = null

  override fun definition() = ModuleDefinition {
    Name("GoogleDriveAuth")

    // Token de acces; null = e nevoie de acordul utilizatorului (`interactive` îl cere pe loc).
    AsyncFunction("authorize") { interactive: Boolean, promise: Promise ->
      val activity = appContext.currentActivity
      val context = activity ?: appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val request = AuthorizationRequest.builder().setRequestedScopes(listOf(Scope(DRIVE_FILE))).build()
      Identity.getAuthorizationClient(context)
        .authorize(request)
        .addOnSuccessListener { result ->
          val pendingIntent = result.pendingIntent
          when {
            !result.hasResolution() -> promise.resolve(tokenOf(result))
            !interactive || activity == null || pendingIntent == null -> promise.resolve(null)
            consent != null -> promise.reject(CodedException("ERR_DRIVE_BUSY", "Conectarea e deja deschisă", null))
            else -> askConsent(activity, pendingIntent, promise)
          }
        }
        .addOnFailureListener { promise.reject(codedError(it)) }
    }

    // Un token refuzat de server (401) rămâne altfel în memoria serviciilor Google.
    AsyncFunction("clearToken") { token: String, promise: Promise ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      Identity.getAuthorizationClient(context)
        .clearToken(ClearTokenRequest.builder().setToken(token).build())
        .addOnCompleteListener { promise.resolve(null) }
    }

    OnActivityResult { activity, payload ->
      if (payload.requestCode != CONSENT_REQUEST) return@OnActivityResult
      val promise = consent ?: return@OnActivityResult
      consent = null
      if (payload.resultCode != Activity.RESULT_OK) {
        promise.reject(CodedException("ERR_DRIVE_CANCELLED", "Conectare anulată", null))
        return@OnActivityResult
      }
      try {
        val result = Identity.getAuthorizationClient(activity).getAuthorizationResultFromIntent(payload.data)
        promise.resolve(tokenOf(result))
      } catch (e: Exception) {
        promise.reject(codedError(e))
      }
    }
  }

  private fun askConsent(activity: Activity, pendingIntent: android.app.PendingIntent, promise: Promise) {
    consent = promise
    try {
      activity.startIntentSenderForResult(pendingIntent.intentSender, CONSENT_REQUEST, null, 0, 0, 0)
    } catch (e: Exception) {
      consent = null
      promise.reject(codedError(e))
    }
  }

  /** Utilizatorul poate debifa accesul la Drive în ecranul de acord: tokenul n-ar folosi la nimic. */
  private fun tokenOf(result: AuthorizationResult): String? =
    if (result.grantedScopes.contains(DRIVE_FILE)) result.accessToken else null

  private fun codedError(e: Exception): CodedException {
    val status = (e as? ApiException)?.statusCode
    val code = when (status) {
      CommonStatusCodes.NETWORK_ERROR, CommonStatusCodes.TIMEOUT -> "ERR_DRIVE_NETWORK"
      CommonStatusCodes.CANCELED -> "ERR_DRIVE_CANCELLED"
      CommonStatusCodes.DEVELOPER_ERROR -> "ERR_DRIVE_CONFIG"
      else -> "ERR_DRIVE_AUTH"
    }
    return CodedException(code, "Google Play services: ${status ?: e.javaClass.simpleName} ${e.message}", e)
  }
}
