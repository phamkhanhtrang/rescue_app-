package expo.modules.gpble

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Looper
import android.util.Log
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig

/**
 * Giữ phao cứu sinh chạy khi tắt màn hình hoặc chuyển sang app khác.
 *
 * - Thông báo thường trực để Android không đóng app.
 * - Tác vụ JavaScript nền: khi app xuống nền, React Native dừng mọi bộ đếm giờ trừ khi còn tác vụ này.
 * - Tự theo dõi vị trí, vì expo-location ngừng cập nhật khi app xuống nền.
 * - START_STICKY: nếu vẫn bị đóng, Android dựng lại dịch vụ và phía JavaScript phát lại phao đã lưu.
 */
class BeaconService : HeadlessJsTaskService(), LocationListener {
  private var taskStarted = false
  private var lastGpsAt = 0L

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (!enterForeground()) {
      reportStart(false)
      stopSelf()
      return START_NOT_STICKY
    }
    isRunning = true
    instance = this
    reportStart(true)
    if (!taskStarted) {
      taskStarted = true
      startTask(HeadlessJsTaskConfig(TASK_NAME, Arguments.createMap(), 0, true))
      watchLocation()
    }
    return START_STICKY
  }

  override fun onDestroy() {
    isRunning = false
    instance = null
    fault = null
    clearAlerts(this)
    try {
      locationManager()?.removeUpdates(this)
    } catch (_: Exception) {
    }
    super.onDestroy()
  }

  private fun enterForeground(): Boolean {
    val notification = buildNotification()
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      return tryForeground { startForeground(NOTIFICATION_ID, notification) }
    }
    val bluetooth = ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
    val withLocation = bluetooth or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
    // Android có thể từ chối phần vị trí khi tự dựng lại dịch vụ: khi đó vẫn phải giữ được phần phát sóng.
    return (hasLocationPermission() && tryForeground { startForeground(NOTIFICATION_ID, notification, withLocation) }) ||
      tryForeground { startForeground(NOTIFICATION_ID, notification, bluetooth) }
  }

  private fun tryForeground(start: () -> Unit): Boolean {
    return try {
      start()
      true
    } catch (e: Exception) {
      Log.w(TAG, "Không chạy nền được: ${e.message}")
      false
    }
  }

  /** Thông báo thường trực, luôn nói đúng phao có đang phát hay không. */
  private fun buildNotification(): Notification {
    val reason = fault
    val text = if (reason == null) {
      "Đội cứu hộ ở gần có thể dò thấy bạn. Chạm để mở phao."
    } else {
      "$reason Phao sẽ tự phát lại khi hết lỗi."
    }
    val builder = newBuilder(this, CHANNEL_ID, "Phao Bluetooth", NotificationManager.IMPORTANCE_LOW)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
    }
    return builder
      .setSmallIcon(if (reason == null) android.R.drawable.stat_sys_data_bluetooth else android.R.drawable.stat_notify_error)
      .setContentTitle(if (reason == null) "Phao Bluetooth đang phát" else "Phao CHƯA phát được")
      .setContentText(text)
      .setStyle(Notification.BigTextStyle().bigText(text))
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .build()
  }

  private fun locationManager() = getSystemService(Context.LOCATION_SERVICE) as? LocationManager

  private fun hasLocationPermission() =
    checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

  @SuppressLint("MissingPermission")
  private fun watchLocation() {
    if (!hasLocationPermission()) return
    val manager = locationManager() ?: return
    for (provider in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) {
      try {
        manager.requestLocationUpdates(provider, LOCATION_INTERVAL_MS, LOCATION_DISTANCE_M, this, Looper.getMainLooper())
      } catch (e: Exception) {
        Log.w(TAG, "Không theo dõi được vị trí từ $provider: ${e.message}")
      }
    }
  }

  override fun onLocationChanged(location: Location) {
    val now = System.currentTimeMillis()
    if (location.provider == LocationManager.GPS_PROVIDER) {
      lastGpsAt = now
    } else if (now - lastGpsAt < GPS_FRESH_MS || location.accuracy > MAX_NETWORK_ACCURACY_M) {
      return // vị trí theo mạng kém chính xác: chỉ dùng khi lâu không có GPS
    }
    onLocation?.invoke(location.latitude, location.longitude)
  }

  // Android 10 trở xuống không có sẵn thân hàm cho ba hàm này nên phải tự khai báo.
  override fun onProviderEnabled(provider: String) = Unit

  override fun onProviderDisabled(provider: String) = Unit

  @Deprecated("Chỉ Android 9 trở xuống còn gọi")
  override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit

  companion object {
    private const val TAG = "GpBeaconService"
    private const val CHANNEL_ID = "gp_beacon"
    private const val ALERT_CHANNEL_ID = "gp_beacon_alert"
    private const val NOTIFICATION_ID = 4750
    private const val ALERT_ID = 4751
    private const val LOCATION_INTERVAL_MS = 30_000L
    private const val LOCATION_DISTANCE_M = 10f
    private const val GPS_FRESH_MS = 5 * 60_000L
    private const val MAX_NETWORK_ACCURACY_M = 200f

    // Phải khớp TASK_NAME trong src/services/beaconBackground.js.
    private const val TASK_NAME = "GpBeaconBackground"

    @Volatile
    var isRunning = false
      private set

    @Volatile
    private var instance: BeaconService? = null

    /** Lý do phao đang không phát được; null = đang phát. */
    @Volatile
    private var fault: String? = null

    private val shownAlerts = mutableSetOf<String>()

    private fun notificationManager(context: Context) =
      context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    private fun newBuilder(context: Context, channelId: String, name: String, importance: Int): Notification.Builder {
      val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val channel = NotificationChannel(channelId, name, importance)
        channel.enableVibration(importance >= NotificationManager.IMPORTANCE_HIGH)
        notificationManager(context).createNotificationChannel(channel)
        Notification.Builder(context, channelId)
      } else {
        @Suppress("DEPRECATION")
        Notification.Builder(context)
      }
      context.packageManager.getLaunchIntentForPackage(context.packageName)?.let { openApp ->
        builder.setContentIntent(
          PendingIntent.getActivity(context, 0, openApp, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        )
      }
      return builder.setVisibility(Notification.VISIBILITY_PUBLIC)
    }

    /** Cập nhật thông báo thường trực. Gọi lại sau khi vừa được cấp quyền thông báo để nó hiện ra. */
    fun setFault(reason: String?) {
      fault = reason
      instance?.let { notificationManager(it).notify(NOTIFICATION_ID, it.buildNotification()) }
    }

    /** Thông báo có chuông và rung. Cùng `tag` thì bản mới thay bản cũ. */
    @Synchronized
    fun showAlert(context: Context, tag: String, title: String, text: String) {
      val builder = newBuilder(context, ALERT_CHANNEL_ID, "Đội cứu hộ liên lạc và sự cố phao", NotificationManager.IMPORTANCE_HIGH)
        .setSmallIcon(android.R.drawable.stat_sys_warning)
        .setContentTitle(title)
        .setContentText(text)
        .setStyle(Notification.BigTextStyle().bigText(text))
        .setAutoCancel(true)
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
        @Suppress("DEPRECATION")
        builder.setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL)
      }
      shownAlerts.add(tag)
      notificationManager(context).notify(tag, ALERT_ID, builder.build())
    }

    @Synchronized
    fun clearAlert(context: Context, tag: String) {
      if (shownAlerts.remove(tag)) notificationManager(context).cancel(tag, ALERT_ID)
    }

    @Synchronized
    fun clearAlerts(context: Context) {
      shownAlerts.toList().forEach { clearAlert(context, it) }
    }

    /** Nơi nhận vị trí mới; GpBleModule gắn vào để chuyển sang JavaScript. */
    @Volatile
    var onLocation: ((Double, Double) -> Unit)? = null

    private var pendingStart: ((Boolean) -> Unit)? = null

    @Synchronized
    private fun reportStart(ok: Boolean) {
      pendingStart?.invoke(ok)
      pendingStart = null
    }

    /** `onResult(true)` khi phao thật sự được giữ chạy nền. */
    fun start(context: Context, onResult: (Boolean) -> Unit) {
      if (isRunning) {
        onResult(true)
        return
      }
      synchronized(this) {
        pendingStart?.invoke(false)
        pendingStart = onResult
      }
      try {
        // Phao luôn được bật lúc app đang mở nên startService là đủ. startForegroundService sẽ làm
        // văng app nếu phao bị tắt ngay, trước khi dịch vụ kịp hiện thông báo.
        context.startService(Intent(context, BeaconService::class.java))
      } catch (e: Exception) {
        Log.w(TAG, "Không khởi động được dịch vụ: ${e.message}")
        reportStart(false)
      }
    }

    fun stop(context: Context) {
      reportStart(false)
      context.stopService(Intent(context, BeaconService::class.java))
    }
  }
}
