package app.fittrack.mobile

import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread

/**
 * Contract tests for the background worker's minimal HTTP client against a real local socket:
 * the rotate-on-refresh payload, the bearer header, and the snake_case ingest body.
 *
 * Uses a raw ServerSocket (java.net is on the Android unit-test boot classpath, jdk.httpserver is
 * not) serving one request per connection.
 */
class FitTrackApiTest {

    private lateinit var serverSocket: ServerSocket
    private lateinit var acceptThread: Thread
    @Volatile private var running = true
    private lateinit var baseUrl: String
    private val lastBody = AtomicReference("")
    private val lastAuth = AtomicReference<String?>(null)
    private val lastPath = AtomicReference("")
    @Volatile private var status = 200
    @Volatile private var responseBody = "{}"

    @Before
    fun setUp() {
        serverSocket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        baseUrl = "http://127.0.0.1:${serverSocket.localPort}/api/v1/"
        acceptThread = thread(isDaemon = true, name = "fittrack-api-test-server") {
            while (running) {
                try {
                    serverSocket.accept().use { socket -> handle(socket) }
                } catch (_: Exception) {
                    // Socket closed during teardown, or a client went away; keep serving.
                }
            }
        }
    }

    private fun handle(socket: Socket) {
        val reader = socket.getInputStream().bufferedReader(Charsets.UTF_8)
        val requestLine = reader.readLine() ?: return
        lastPath.set(requestLine.split(" ").getOrElse(1) { "" })
        var contentLength = 0
        var auth: String? = null
        while (true) {
            val line = reader.readLine() ?: break
            if (line.isEmpty()) break
            val colon = line.indexOf(':')
            if (colon <= 0) continue
            val name = line.substring(0, colon).trim()
            val value = line.substring(colon + 1).trim()
            if (name.equals("Content-Length", ignoreCase = true)) contentLength = value.toIntOrNull() ?: 0
            if (name.equals("Authorization", ignoreCase = true)) auth = value
        }
        val body = CharArray(contentLength)
        var read = 0
        while (read < contentLength) {
            val n = reader.read(body, read, contentLength - read)
            if (n < 0) break
            read += n
        }
        lastAuth.set(auth)
        lastBody.set(String(body, 0, read))
        val bytes = responseBody.toByteArray(Charsets.UTF_8)
        val reason = if (status in 200..299) "OK" else "Error"
        val out = socket.getOutputStream()
        out.write(
            ("HTTP/1.1 $status $reason\r\nContent-Type: application/json\r\n" +
                "Content-Length: ${bytes.size}\r\nConnection: close\r\n\r\n").toByteArray(Charsets.US_ASCII),
        )
        out.write(bytes)
        out.flush()
    }

    @After
    fun tearDown() {
        running = false
        serverSocket.close()
        acceptThread.join(2000)
    }

    @Test
    fun refreshPostsSnakeCaseTokenAndReturnsRotatedPair() {
        status = 200
        responseBody = """{"access_token":"access-2","refresh_token":"refresh-2","expires_at":"2026-12-17T12:00:00Z"}"""
        val tokens = FitTrackApi(baseUrl).refresh("refresh-1")

        assertEquals("/api/v1/auth/refresh", lastPath.get())
        assertEquals("refresh-1", JSONObject(lastBody.get()).getString("refreshToken"))
        assertNull(lastAuth.get())
        assertEquals("access-2", tokens.accessToken)
        assertEquals("refresh-2", tokens.refreshToken)
    }

    @Test
    fun refreshKeepsTheOldRefreshTokenWhenTheServerOmitsANewOne() {
        status = 200
        responseBody = """{"access_token":"access-3"}"""
        val tokens = FitTrackApi(baseUrl).refresh("refresh-old")
        assertEquals("access-3", tokens.accessToken)
        assertEquals("refresh-old", tokens.refreshToken)
    }

    @Test
    fun refreshFailureCarriesTheHttpStatusSoTheCallerCanTellPermanentFromTransient() {
        status = 401
        responseBody = """{"code":"invalid_token"}"""
        val error = assertThrows(FitTrackApi.ApiException::class.java) {
            FitTrackApi(baseUrl).refresh("stale")
        }
        assertEquals(401, error.status)
    }

    @Test
    fun postRecordsSendsBearerTokenAndIngestBodyWithoutUserId() {
        status = 200
        responseBody = """{"accepted":1}"""
        val records = JSONArray().put(
            JSONObject()
                .put("record_id", "fittrack-hc-steps-2026-12-17")
                .put("record_type", "steps")
                .put("start_time", "2026-12-16T18:30:00Z")
                .put("end_time", "2026-12-17T10:00:00Z")
                .put("value", 4470.0)
                .put("unit", "count"),
        )

        FitTrackApi(baseUrl).postRecords("access-1", "dev-1", records, "Asia/Kolkata")

        assertEquals("/api/v1/health/devices/dev-1/records", lastPath.get())
        assertEquals("Bearer access-1", lastAuth.get())
        val body = JSONObject(lastBody.get())
        assertEquals(1, body.getJSONArray("records").length())
        assertEquals(4470.0, body.getJSONArray("records").getJSONObject(0).getDouble("value"), 0.0)
        assertEquals(0, body.getJSONArray("deleted_record_ids").length())
        assertEquals("granted", body.getString("permission_status"))
        assertEquals("Asia/Kolkata", body.getString("timezone"))
        assertTrue(!body.has("user_id"))
    }

    @Test
    fun postRecordsThrowsApiExceptionWithStatus() {
        status = 401
        responseBody = """{"code":"invalid_token"}"""
        val error = assertThrows(FitTrackApi.ApiException::class.java) {
            FitTrackApi(baseUrl).postRecords("expired", "dev-1", JSONArray(), "UTC")
        }
        assertEquals(401, error.status)
    }
}
