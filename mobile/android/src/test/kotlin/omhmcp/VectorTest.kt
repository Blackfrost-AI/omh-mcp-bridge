package omhmcp

import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlin.test.assertFailsWith

/**
 * Cross-platform parity: every vector in ../../test-vectors/tokens.json
 * (relative to the Gradle test working dir, mobile/android) must be
 * accepted/rejected identically to the JS and Swift clients.
 */
class VectorTest {

    private val vectors: JSONObject by lazy {
        val file = File("../../test-vectors/tokens.json")
        assertTrue(file.exists(), "Vector file missing at ${file.absolutePath}")
        JSONObject(file.readText())
    }

    private fun vectorList(section: String, key: String): List<String> {
        val arr = vectors.getJSONObject(section).getJSONArray(key)
        return (0 until arr.length()).map { arr.getString(it) }
    }

    @Test
    fun vectorFileLoads() {
        assertTrue(vectors.has("tokens"), "vectors missing 'tokens' section")
        assertTrue(vectors.has("urls"), "vectors missing 'urls' section")
        assertTrue(vectorList("tokens", "valid").isNotEmpty())
        assertTrue(vectorList("tokens", "invalid").isNotEmpty())
        assertTrue(vectorList("urls", "valid").isNotEmpty())
        assertTrue(vectorList("urls", "invalid").isNotEmpty())
    }

    @Test
    fun validTokensAreAccepted() {
        for (token in vectorList("tokens", "valid")) {
            assertTrue(
                HttpsTransport.isValidToken(token),
                "Expected valid token to be accepted: \"$token\""
            )
        }
    }

    @Test
    fun invalidTokensAreRejected() {
        for (token in vectorList("tokens", "invalid")) {
            assertFalse(
                HttpsTransport.isValidToken(token),
                "Expected invalid token to be rejected: \"$token\""
            )
        }
    }

    @Test
    fun validUrlsAreAccepted() {
        for (url in vectorList("urls", "valid")) {
            val result = runCatching { HttpsTransport.validateEndpoint(url) }
            val detail = result.exceptionOrNull()?.let { " — got ${it.message}" } ?: ""
            assertTrue(result.isSuccess, "Expected valid URL to be accepted: $url$detail")
        }
    }

    @Test
    fun invalidUrlsAreRejected() {
        for (url in vectorList("urls", "invalid")) {
            assertFailsWith<InvalidConfigurationError>(
                "Expected invalid URL to be rejected: $url"
            ) {
                HttpsTransport.validateEndpoint(url)
            }
        }
    }

    @Test
    fun explicitParityChecks() {
        // "tokén123" (é = U+00E9) must be VALID per the shared vectors.
        assertTrue(HttpsTransport.isValidToken("tokén123"))
        // Control chars below 0x20 and DEL are rejected.
        assertFalse(HttpsTransport.isValidToken("\u0007bell"))
        assertFalse(HttpsTransport.isValidToken("\u007Fdel"))
        // ECMAScript whitespace members are rejected.
        assertFalse(HttpsTransport.isValidToken("\u00A0"))
        assertFalse(HttpsTransport.isValidToken("\uFEFF"))
        assertFalse(HttpsTransport.isValidToken("\u3000"))
        // Regular printables and non-ASCII beyond the WS set are fine.
        assertTrue(HttpsTransport.isValidToken("sym!@#$%^&*()"))
        assertTrue(HttpsTransport.isValidToken("unicode-\u2713-token"))
    }
}