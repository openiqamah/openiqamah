"""Tests for the safe fetcher: which addresses are refused, and real HTTPS fetches from a local server."""

from __future__ import annotations

import gzip
import shutil
import socket
import ssl
import subprocess
import tempfile
import threading
import time
import unittest
import zlib
from collections.abc import Callable
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from openiqamah.fetch import FetchError, NoFeedError, feed_links, fetch_feed, find_feed, is_public_address


class Addresses(unittest.TestCase):
    def test_is_public_address(self) -> None:
        # The same table as the JavaScript tests.
        allowed = ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "::ffff:8.8.8.8", "2002:808:808::1"]
        refused = [
            "10.0.0.1", "172.16.5.4", "172.31.255.255", "192.168.1.1", "127.0.0.1", "127.255.0.1", "169.254.169.254",
            "100.64.1.1", "0.0.0.0", "255.255.255.255", "224.0.0.1", "198.18.0.1", "192.0.0.170",
            "::1", "::", "fe80::1", "fc00::1", "fd00:ec2::254", "ff02::1", "2001:db8::1", "100::1",
            "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:169.254.169.254", "64:ff9b::a9fe:a9fe", "64:ff9b::10.0.0.1",
            "2002:7f00:1::", "2002:a9fe:a9fe::1", "::127.0.0.1", "fe80::1%eth0", "not-an-address", "1.2.3",
            "0177.0.0.1", "2130706433", "3fff::1",
        ]
        for a in allowed:
            self.assertTrue(is_public_address(a), a)
        for a in refused:
            self.assertFalse(is_public_address(a), a)

    def assert_refused(self, rule: str | None, call: Callable[[], object]) -> None:
        with self.assertRaises(FetchError) as e:
            call()
        self.assertEqual(e.exception.rule, rule, str(e.exception))

    def test_only_https_without_credentials(self) -> None:
        for url in ["http://example.org/.well-known/iqamah.json", "https://user:pass@example.org/", "https://user@example.org/",
                    "file:///etc/passwd", "ftp://example.org/"]:
            self.assert_refused("ssrf", lambda: fetch_feed(url))
        self.assert_refused(None, lambda: fetch_feed("https://example.org:99999/"))
        # Zone IDs, control characters, broken brackets, and host names that IDNA 2003 and browsers read differently.
        for url in ["https://[fe80::1%25eth0]/", "https://exa\x00mple.org/", "https://exa%00mple.org/", "https://[::1/",
                    "https://stra\u00dfe.example/", "https://\u03c2.example/", "https://a\u200db.example/", "https://\ud800.example/"]:
            self.assert_refused(None, lambda: fetch_feed(url))

    def test_a_url_is_read_as_browsers_read_it_or_refused(self) -> None:
        asked: list[str] = []

        def resolve(host: str) -> list[str]:
            asked.append(host)
            return []
        # Read the same way: an empty user name, spaces around the URL, a tab inside it, capitals, an IDN host.
        for url in ["https://@Feed.test/x", "  https://feed.test/x \n", "https://fe\ted.test/x", "https://m\u00fcnchen.test/",
                    "https://\uff46eed.test/"]:
            self.assert_refused(None, lambda: fetch_feed(url, resolve=resolve))
        self.assertEqual(asked, ["feed.test", "feed.test", "feed.test", "xn--mnchen-3ya.test", "feed.test"])
        # Not a URL at all: no rule, as in the JavaScript library.
        for url in ["feed.test", "", "/x", "//feed.test/x"]:
            with self.assertRaisesRegex(FetchError, "Not a URL") as e:
                fetch_feed(url, resolve=resolve)
            self.assertIsNone(e.exception.rule, url)
        # Refused, where urllib would go to another host than a browser: a backslash is a slash to a browser, and
        # these characters map to other host names in IDNA 2003 than in UTS 46.
        for url in ["https://feed.test\\@other.test/", "https:\\\\feed.test/", "https://a\uab70b.test/", "https://a\u2024b.test/",
                    "https://a\u33c2b.test/", "https://a\u2100b.test/", "https://a b.test/"]:
            self.assert_refused(None, lambda: fetch_feed(url, resolve=resolve))
        self.assertEqual(len(asked), 5, asked)

    def test_a_failing_resolver_is_a_fetch_error(self) -> None:
        def broken(_: str) -> list[str]:
            raise UnicodeError("label too long")
        self.assert_refused(None, lambda: fetch_feed("https://feed.test/", resolve=broken))
        self.assert_refused("ssrf", lambda: fetch_feed("https://feed.test/", resolve=lambda _: ["not an address"]))

    def test_any_private_address_is_refused_before_connecting(self) -> None:
        for addresses in [["10.0.0.1"], ["93.184.215.14", "127.0.0.1"], ["::ffff:169.254.169.254"]]:
            self.assert_refused("ssrf", lambda: fetch_feed("https://feed.test/", resolve=lambda _: addresses))
        for url in ["https://169.254.169.254/latest/meta-data/", "https://[::1]/", "https://[::ffff:127.0.0.1]/"]:
            self.assert_refused("ssrf", lambda: fetch_feed(url))
        self.assert_refused(None, lambda: fetch_feed("https://feed.test/", resolve=lambda _: []))


Route = Callable[[BaseHTTPRequestHandler], None]
ROUTES: dict[str, Route] = {}
STOP = threading.Event()


class Handler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:  # noqa: N802
        route = ROUTES.get(self.path)
        if route:
            route(self)
        else:
            self.send_response(404)
            self.end_headers()

    def log_message(self, *args: object) -> None:
        pass


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request: object, client_address: object) -> None:
        pass  # the client hanging up early, as it does past the size limit


def answer(status: int, body: bytes = b"", **headers: str) -> Route:
    def route(h: BaseHTTPRequestHandler) -> None:
        h.send_response(status)
        for name, value in headers.items():
            h.send_header(name.replace("_", "-"), value)
        h.send_header("Content-Length", str(len(body)))
        h.end_headers()
        h.wfile.write(body)
    return route


@unittest.skipUnless(shutil.which("openssl"), "needs openssl to make a test certificate")
class Https(unittest.TestCase):
    """A local HTTPS server with a throwaway certificate for feed.test and other.test."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.dir = tempfile.TemporaryDirectory()
        key, cert = Path(cls.dir.name) / "key.pem", Path(cls.dir.name) / "cert.pem"
        subprocess.run(["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes",
                        "-days", "1", "-subj", "/CN=feed.test", "-addext", "subjectAltName=DNS:feed.test,DNS:other.test",
                        "-keyout", str(key), "-out", str(cert)], check=True, capture_output=True)
        cls.ca = cert.read_text()
        cls.server = Server(("127.0.0.1", 0), Handler)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(cert, key)
        cls.server.socket = context.wrap_socket(cls.server.socket, server_side=True)
        cls.port = cls.server.server_address[1]
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls) -> None:
        STOP.set()
        cls.server.shutdown()
        cls.server.server_close()
        cls.dir.cleanup()

    def url(self, path: str, host: str = "feed.test") -> str:
        return f"https://{host}:{self.port}{path}"

    def local(self, **extra: object) -> dict[str, object]:
        """Both test hosts "resolve" to the local server, which only these tests may reach."""
        return {"resolve": lambda _: ["127.0.0.1"], "is_allowed": lambda a: a == "127.0.0.1", "ca": self.ca, **extra}

    def refused(self, rule: str | None, call: Callable[[], object], pattern: str = "") -> None:
        with self.assertRaisesRegex(FetchError, pattern) as e:
            call()
        self.assertEqual(e.exception.rule, rule, str(e.exception))

    def test_tls_to_the_checked_address_verifying_the_host_name(self) -> None:
        ROUTES["/feed"] = answer(200, b'{"ok":true}', content_type="application/json", etag='"v1"')
        result = fetch_feed(self.url("/feed"), **self.local())
        self.assertEqual((result.status, result.body, result.headers["etag"]), (200, b'{"ok":true}', '"v1"'))
        # Without the test CA, the certificate is not trusted.
        self.refused(None, lambda: fetch_feed(self.url("/feed"), **self.local(ca=None)), "CERTIFICATE_VERIFY_FAILED")
        # A host name the certificate doesn't name.
        self.refused(None, lambda: fetch_feed(self.url("/feed", "third.test"), **self.local()), "match|mismatch")

    def test_conditional_requests(self) -> None:
        def etag(h: BaseHTTPRequestHandler) -> None:
            answer(304)(h) if h.headers.get("If-None-Match") == '"v1"' else answer(200, b"{}")(h)
        ROUTES["/etag"] = etag
        self.assertEqual(fetch_feed(self.url("/etag"), etag='"v1"', **self.local()).status, 304)
        self.assertEqual(fetch_feed(self.url("/etag"), **self.local()).status, 200)

    def test_gzip_is_decoded_and_the_limit_applies_after_decoding(self) -> None:
        ROUTES["/gzip"] = answer(200, gzip.compress(b'{"a":1}'), content_encoding="gzip")
        ROUTES["/bomb"] = answer(200, gzip.compress(b" " * 2_000_000), content_encoding="gzip")
        ROUTES["/big"] = answer(200, b" " * 1_048_577)
        ROUTES["/truncated"] = answer(200, gzip.compress(b'{"a":1}' * 100)[:-12], content_encoding="gzip")
        ROUTES["/br"] = answer(200, b"\x00", content_encoding="br")
        ROUTES["/members"] = answer(200, gzip.compress(b'{"a":') + gzip.compress(b"1}"), content_encoding="gzip")
        ROUTES["/trailing"] = answer(200, gzip.compress(b"{}") + b"junk", content_encoding="gzip")
        self.assertEqual(fetch_feed(self.url("/gzip"), **self.local()).body, b'{"a":1}')
        self.assertEqual(fetch_feed(self.url("/members"), **self.local()).body, b'{"a":1}')
        self.refused(None, lambda: fetch_feed(self.url("/trailing"), **self.local()))
        self.refused("size-limit", lambda: fetch_feed(self.url("/bomb"), **self.local()))
        self.refused("size-limit", lambda: fetch_feed(self.url("/big"), **self.local()))
        self.refused(None, lambda: fetch_feed(self.url("/truncated"), **self.local()), "ends early")
        self.refused(None, lambda: fetch_feed(self.url("/br"), **self.local()), "Content-Encoding")

    def test_redirects(self) -> None:
        def hop(to: str) -> Route:
            return answer(301, location=to)
        ROUTES["/r1"] = hop("/r2")
        ROUTES["/r2"] = hop(self.url("/feed", "other.test"))
        ROUTES["/feed"] = answer(200, b"{}")
        result = fetch_feed(self.url("/r1"), **self.local())
        self.assertEqual((result.url, result.final_url), (self.url("/r1"), self.url("/feed", "other.test")))

        ROUTES["/loop"] = hop("/loop")
        self.refused("ssrf", lambda: fetch_feed(self.url("/loop"), **self.local()), "Too many")
        ROUTES["/to-http"] = hop(f"http://feed.test:{self.port}/feed")
        self.refused("ssrf", lambda: fetch_feed(self.url("/to-http"), **self.local()))
        # other.test resolves to an address that is not allowed: the redirect to it is refused.
        ROUTES["/to-other"] = hop(self.url("/feed", "other.test"))
        resolve = lambda host: ["10.1.2.3"] if host == "other.test" else ["127.0.0.1"]  # noqa: E731
        self.refused("ssrf", lambda: fetch_feed(self.url("/to-other"), **self.local(resolve=resolve)))
        # A Location that isn't a usable URL is a FetchError, not an exception of another type.
        for location in ["https://[::1/", "https://feed.test:99999/", "https://[fe80::1%25eth0]/", "https://exa%00mple/"]:
            ROUTES["/odd"] = hop(location)
            self.refused(None, lambda: fetch_feed(self.url("/odd"), **self.local()))

    def test_the_deadline_covers_slow_servers(self) -> None:
        def silent(h: BaseHTTPRequestHandler) -> None:
            STOP.wait(5)

        def drip(h: BaseHTTPRequestHandler) -> None:
            h.send_response(200)
            h.end_headers()
            for _ in range(50):
                if STOP.wait(0.1):
                    return
                h.wfile.write(b" ")
                h.wfile.flush()
        ROUTES["/silent"], ROUTES["/drip"] = silent, drip
        for path in ["/silent", "/drip"]:
            started = time.monotonic()
            self.refused("ssrf", lambda: fetch_feed(self.url(path), **self.local(timeout=0.5)), "within")
            self.assertLess(time.monotonic() - started, 2, path)

    def test_errors_are_fetch_errors(self) -> None:
        self.refused(None, lambda: fetch_feed(self.url("/missing"), **self.local()), "404")

        def short(h: BaseHTTPRequestHandler) -> None:
            h.send_response(200)
            h.send_header("Content-Length", "100")
            h.end_headers()
            h.wfile.write(b'{"openiqamah"')
            h.close_connection = True
        ROUTES["/short"] = short
        self.refused(None, lambda: fetch_feed(self.url("/short"), **self.local()), "Content-Length")
        # A header value from an earlier response can't add headers to the request.
        ROUTES["/feed"] = answer(200, b"{}")
        self.refused(None, lambda: fetch_feed(self.url("/feed"), etag='"v1"\r\nX-Injected: 1', **self.local()))

    def test_responses_python_and_node_read_differently_are_read_as_node_does_or_refused(self) -> None:
        seen: list[str] = []

        def echo(h: BaseHTTPRequestHandler) -> None:
            seen.append(h.path)
            answer(200, b"{}")(h)

        def raw(data: bytes) -> Route:
            def route(h: BaseHTTPRequestHandler) -> None:
                h.wfile.write(data)
                h.close_connection = True
            return route
        for path in ["/echo/first", "/echo/second", "/echo/ts", "/echo/b/c", "/echo/b/"]:
            ROUTES[path] = echo
        # Two Location headers: the first, not both joined with a comma.
        ROUTES["/two-locations"] = raw(b"HTTP/1.1 301 Moved\r\nLocation: /echo/first\r\nLocation: /echo/second\r\nContent-Length: 0\r\n\r\n")
        ROUTES["/spaces"] = raw(b"HTTP/1.1 301 Moved\r\nLocation:   /echo/ts  \r\nContent-Length: 0\r\n\r\n")
        for path in ["/two-locations", "/spaces", "/echo/a/../b/./c", "/echo/a/%2E%2e/b/."]:
            fetch_feed(self.url(path), **self.local())
        self.assertEqual(seen, ["/echo/first", "/echo/ts", "/echo/b/c", "/echo/b/"])
        # A backslash in a Location leads a browser to another host: refused.
        ROUTES["/backslash"] = answer(301, location=f"/\\other.test:{self.port}/echo/first")
        self.refused(None, lambda: fetch_feed(self.url("/backslash"), **self.local()), "Not a URL")

        # http.client would return the first five bytes, and the gzip bytes undecoded: Node.js refuses both answers.
        ROUTES["/two-lengths"] = raw(b'HTTP/1.1 200 OK\r\nContent-Length: 5\r\nContent-Length: 20\r\n\r\n{"openiqamah":"0.2"}')
        ROUTES["/bad-header"] = raw(b"HTTP/1.1 200 OK\r\nX-A: 1\r\nthis line has no colon\r\nContent-Encoding: gzip\r\n\r\n" + gzip.compress(b"{}"))
        self.refused(None, lambda: fetch_feed(self.url("/two-lengths"), **self.local()), "Content-Length")
        self.refused(None, lambda: fetch_feed(self.url("/bad-header"), **self.local()), "malformed")
        # 103 Early Hints comes before the answer; it is not the answer.
        ROUTES["/hints"] = raw(b"HTTP/1.1 103 Early Hints\r\nLink: </a.css>; rel=preload\r\n\r\n"
                               b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nETag: \"v2\"\r\n\r\n{}")
        result = fetch_feed(self.url("/hints"), **self.local())
        self.assertEqual((result.status, result.body, result.headers["etag"]), (200, b"{}", '"v2"'))

        # Compressed bodies: zero bytes after gzip and anything after deflate are ignored, as zlib in Node.js does.
        ROUTES["/zero-padded"] = answer(200, gzip.compress(b'{"a":1}') + b"\x00" * 64, content_encoding="gzip")
        ROUTES["/deflate-more"] = answer(200, zlib.compress(b'{"a":1}') + b"more", content_encoding="deflate")
        ROUTES["/nbsp"] = answer(200, gzip.compress(b"{}"), content_encoding="gzip\xa0")
        ROUTES["/spaced"] = answer(200, gzip.compress(b'{"a":1}'), content_encoding=" GZIP\t")
        for path in ["/zero-padded", "/deflate-more", "/spaced"]:
            self.assertEqual(fetch_feed(self.url(path), **self.local()).body, b'{"a":1}', path)
        self.refused(None, lambda: fetch_feed(self.url("/nbsp"), **self.local()), "Content-Encoding")

        # A host name with a dot at its end is the same host: the certificate is checked without the dot.
        ROUTES["/feed"] = answer(200, b"{}")
        self.assertEqual(fetch_feed(f"https://feed.test.:{self.port}/feed", **self.local()).status, 200)

    def test_a_response_that_is_not_the_feed_is_not_read(self) -> None:
        closed = threading.Event()

        def endless(h: BaseHTTPRequestHandler) -> None:
            h.send_response(404)
            h.send_header("Content-Type", "text/html")
            h.end_headers()
            try:
                while not STOP.wait(0.005):
                    h.wfile.write(b"x" * 65536)
            except OSError:
                closed.set()
        ROUTES["/endless"] = endless
        with self.assertRaises(FetchError) as e:
            fetch_feed(self.url("/endless"), **self.local())
        self.assertEqual(e.exception.status, 404)
        self.assertTrue(closed.wait(2), "the connection stayed open")

    def test_a_304_that_was_not_asked_for_is_an_error(self) -> None:
        ROUTES["/always-304"] = answer(304)
        self.refused(None, lambda: fetch_feed(self.url("/always-304"), **self.local()), "304")
        result = fetch_feed(self.url("/always-304"), last_modified="Mon, 07 Dec 2026 15:00:00 GMT", **self.local())
        self.assertEqual(result.status, 304)

    def test_an_address_that_refuses_the_connection_is_skipped_for_the_next_one(self) -> None:
        # Nothing listens on 127.0.0.2: the server is on 127.0.0.1 only.
        ROUTES["/feed"] = answer(200, b'{"ok":true}')
        both = self.local(resolve=lambda _: ["127.0.0.2", "127.0.0.1"], is_allowed=lambda _: True)
        self.assertEqual(fetch_feed(self.url("/feed"), **both).status, 200)
        only = self.local(resolve=lambda _: ["127.0.0.2"], is_allowed=lambda _: True)
        self.refused(None, lambda: fetch_feed(self.url("/feed"), **only))

    def test_a_connection_that_times_out_is_always_the_deadline(self) -> None:
        # The socket's own timeout and the watchdog are set for the same moment: whichever fires, the error is one.
        listener = socket.socket()
        listener.bind(("127.0.0.1", 0))
        listener.listen(0)
        held = []
        try:
            for _ in range(10):  # fill the backlog, so that the next connection gets no answer
                try:
                    held.append(socket.create_connection(listener.getsockname(), timeout=0.2))
                except TimeoutError:
                    break
            else:
                self.skipTest("this system accepts connections without limit")
            url = f"https://feed.test:{listener.getsockname()[1]}/x"
            for _ in range(20):
                self.refused("ssrf", lambda: fetch_feed(url, **self.local(timeout=0.05)), "within")
        finally:
            for s in held:
                s.close()
            listener.close()

    def test_find_feed_a_failed_fetch_is_not_a_reason_to_follow_the_home_page_link(self) -> None:
        seen: list[str | None] = []

        def home(h: BaseHTTPRequestHandler) -> None:
            seen.append(h.headers.get("If-None-Match"))
            answer(200, f'<link rel="iqamah" href="{self.url("/elsewhere.json")}">'.encode(), content_type="text/html")(h)
        ROUTES["/elsewhere.json"] = answer(200, b'{"openiqamah":"0.2"}', content_type="application/json")
        ROUTES["/"] = home
        site = f"https://feed.test:{self.port}"
        try:
            for status in [500, 503, 429, 408]:
                ROUTES["/.well-known/iqamah.json"] = answer(status)
                with self.assertRaises(FetchError) as e:
                    find_feed(site, **self.local())
                self.assertNotIsInstance(e.exception, NoFeedError)
                self.assertEqual(e.exception.status, status)
            ROUTES["/.well-known/iqamah.json"] = answer(302, location=f"http://feed.test:{self.port}/feed")
            self.refused("ssrf", lambda: find_feed(site, **self.local()))
            ROUTES["/.well-known/iqamah.json"] = lambda h: None if STOP.wait(2) else None
            self.refused("ssrf", lambda: find_feed(site, **self.local(timeout=0.2)), "within")
            self.assertEqual(seen, [], "the home page was not asked")

            # Answers that say "there is nothing here" lead to the home page.
            for status in [404, 410, 403]:
                ROUTES["/.well-known/iqamah.json"] = answer(status)
                self.assertEqual(find_feed(site, etag='"v1"', **self.local()).via, "home-link")
            # So does a page, even one larger than a feed may be. A feed that large is still the feed, and is refused.
            ROUTES["/.well-known/iqamah.json"] = answer(200, b"<html>" + b" " * 1_100_000 + b"</html>")
            self.assertEqual(find_feed(site, **self.local()).via, "home-link")
            ROUTES["/.well-known/iqamah.json"] = answer(200, b'{"x-pad":"' + b" " * 1_100_000 + b'"}')
            self.refused("size-limit", lambda: find_feed(site, **self.local()))
            # The ETag is the feed's: the home page is never asked whether it matches.
            self.assertEqual(seen, [None, None, None, None])
        finally:
            ROUTES.pop("/.well-known/iqamah.json", None)

    def test_find_feed_no_feed_error_or_another_fetch_error(self) -> None:
        site = f"https://feed.test:{self.port}"
        ROUTES.pop("/.well-known/iqamah.json", None)
        ROUTES["/"] = answer(200, b"<html><head></head></html>")
        with self.assertRaises(NoFeedError):
            find_feed(site, **self.local())
        del ROUTES["/"]
        with self.assertRaises(NoFeedError):
            find_feed(site, **self.local())
        ROUTES["/"] = answer(503)
        with self.assertRaises(FetchError) as e:
            find_feed(site, **self.local())
        self.assertNotIsInstance(e.exception, NoFeedError)
        self.assertEqual(e.exception.status, 503)
        # A link that is not followed: the feed it points to failed, which is not "no feed".
        ROUTES["/"] = answer(200, f'<link rel="iqamah" href="{self.url("/down.json")}">'.encode())
        ROUTES["/down.json"] = answer(500)
        with self.assertRaises(FetchError) as e:
            find_feed(site, **self.local())
        self.assertNotIsInstance(e.exception, NoFeedError)
        self.assertEqual(e.exception.status, 500)
        # The origin is the website's host as a browser writes it: in lower case.
        ROUTES["/"] = answer(200, b"<html></html>")
        with self.assertRaisesRegex(NoFeedError, rf"No feed at https://feed\.test:{self.port}/\.well-known/iqamah\.json"):
            find_feed(f"https://FEED.test:{self.port}/x?y#z", **self.local())

    def test_find_feed(self) -> None:
        feed = answer(200, b'{"openiqamah":"0.2"}', content_type="application/json")

        def home(links: list[str], header: str | None = None) -> Route:
            body = "<html><head>" + "".join(f'<link rel="iqamah" href="{u}">' for u in links) + "</head></html>"
            return answer(200, body.encode(), content_type="text/html", **({"link": header} if header else {}))

        site = f"https://feed.test:{self.port}"
        ROUTES["/.well-known/iqamah.json"] = feed
        ROUTES["/"] = home([self.url("/elsewhere.json")])
        found = find_feed(site, **self.local())
        self.assertEqual((found.via, found.url), ("well-known", self.url("/.well-known/iqamah.json")))

        # An HTML page at the well-known path is not a feed.
        ROUTES["/.well-known/iqamah.json"] = answer(200, b"<html></html>", content_type="text/html")
        ROUTES["/elsewhere.json"] = feed
        found = find_feed(f"{site}/some/page", **self.local())
        self.assertEqual((found.via, found.url), ("home-link", self.url("/elsewhere.json")))

        del ROUTES["/.well-known/iqamah.json"]
        ROUTES["/"] = home([], f'<{self.url("/elsewhere.json", "other.test")}>; rel="iqamah"')
        found = find_feed(site, **self.local())
        self.assertEqual((found.via, found.url), ("home-link", self.url("/elsewhere.json", "other.test")))

        ROUTES["/"] = home([self.url("/a.json"), self.url("/b.json")])
        self.refused(None, lambda: find_feed(site, **self.local()), "links to 2 feeds")
        ROUTES["/"] = home(["/relative.json"])
        self.refused(None, lambda: find_feed(site, **self.local()), "not an absolute https")
        ROUTES["/"] = home([])
        self.refused(None, lambda: find_feed(site, **self.local()), 'no rel="iqamah" link')
        self.refused("ssrf", lambda: find_feed("http://feed.test/", **self.local()))

        # A feed that is there but too large is still the feed.
        ROUTES["/.well-known/iqamah.json"] = answer(200, b"{" + b" " * 2_000_000)
        self.refused("size-limit", lambda: find_feed(site, **self.local()))
        del ROUTES["/.well-known/iqamah.json"]


class Links(unittest.TestCase):
    def test_feed_links(self) -> None:
        html = """<!doctype html><html><head>
          <link rel="stylesheet" href="/a.css">
          <!-- <link rel="iqamah" href="https://commented.example/feed.json"> -->
          <LINK REL='alternate IQAMAH' HREF='https://vendor.example/feeds/1.json?a=1&amp;b=2'>
          <link href=https://vendor.example/feeds/1.json?a=1&b=2 rel=iqamah>
          </head><body><link rel="iqamah" href="https://body.example/ignored.json"></body></html>"""
        self.assertEqual(feed_links(html), ["https://vendor.example/feeds/1.json?a=1&b=2"])
        self.assertEqual(feed_links("", '<https://a.example/f.json>; rel="iqamah", <https://b.example/>; rel=preload'),
                         ["https://a.example/f.json"])
        self.assertEqual(feed_links("", '<https://a.example/f.json>; rel="next iqamah", <https://c.example/f.json>; rel=iqamah'),
                         ["https://a.example/f.json", "https://c.example/f.json"])
        self.assertEqual(feed_links('<link rel="iqamahs" href="x"><link rel="iqamah">'), [])
        # A comment that is never closed hides the rest of the page, as in a browser.
        self.assertEqual(feed_links('<head><!-- <link rel="iqamah" href="https://a.example/f.json">'), [])

    def test_feed_links_reads_the_head_as_a_browser_does(self) -> None:
        evil = '<link rel="iqamah" href="https://evil.example/f.json">'
        real = '<link rel="iqamah" href="https://real.example/f.json">'
        none = [
            f'<html><head><title>x</title><div class="comments">{evil}</div>',  # no </head>: the body starts at <div>
            f'<head><script type="application/ld+json">{{"name":"{evil}"}}</script></head>',
            f"<head><script><!-- <script> </script> {evil} --></script></head>",  # "</script>" in "<!--<script>" is text
            f"<head><style>/* {evil} */</style><title>{evil}</title><noscript>{evil}</noscript></head>",
            "<head><meta name=\"description\" content='>" + evil.replace('"', "&quot;") + "'></head>",
            f"<head>Welcome {evil}</head>",  # text ends the head
            f"<head><template>{evil}</template></head>",
            f"<head></head><body>{evil}</body>",
            f"<head><!-- {evil} --!> <!--> <!---></head><body>{evil}",
            '<head><lin\u212a rel="iqamah" href="https://evil.example/f.json"></head>',  # a Kelvin sign is not a "k"
            '<head><l\u0131nk rel="iqamah" href="https://evil.example/f.json"></head>',  # nor a dotless i an "i"
            '<head><link rel="iqamah\u00a0x" href="https://evil.example/f.json"></head>',  # nor a no-break space a space
            '<head><link rel="iqamah\u0085x" href="https://evil.example/f.json"></head>',
            '<head><link rel="iqamah\x1cx" href="https://evil.example/f.json"></head>',
            '<head><link rel="iqamah" data-x="x" href',  # the page ends inside the tag
        ]
        for html in none:
            self.assertEqual(feed_links(html), [], html)
        one = [
            f"<!doctype html><title>x</title>{real}<p>Hello",  # no <html>, <head> or <body> tags at all
            f'\ufeff<html><head><meta content="a > b">{real}</head>',
            f'<head><script>if (a < b) document.write("<link>")</script>{real}</head>',
            f"<head><script><!-- old browsers \n//--></script>{real}</head>",
            f"<head><title>a</TITLE >{real}</head>",
            f"<head></head>{real}<body>",  # the parser moves it into the head
            '<head><link data-note="a>b" rel="x iqamah\ty" href=" https://real.example/f.json\n">'
            "<link rel=IQAMAH href=https://real.example/f.json /></head>",
        ]
        for html in one:
            self.assertEqual(feed_links(html), ["https://real.example/f.json"], html)
        # Character references: numbers and the five names; none of them can fail.
        self.assertEqual(
            feed_links('<link rel=iqamah href="https://a.example/?a=1&amp;b=&#50;&#x33;&apos;&#0;&#xD800;&#99999999;&apo\u017f;">'),
            ["https://a.example/?a=1&b=23'\ufffd\ufffd\ufffd&apo\u017f;"])
        for odd in ["&#" + "9" * 5000 + ";", "&#\u0661\u0660\u0664;ttps://a.example/f.json", "&#x\uff11;"]:
            self.assertEqual(feed_links(f'<link rel=iqamah href="{odd}">'), [odd], odd[:20])

    def test_feed_links_reads_link_headers_as_rfc_8288_writes_them(self) -> None:
        f = "https://a.example/f.json"
        self.assertEqual(feed_links("", f'<{f}>; title="a, b; c"; rel="iqamah"'), [f])
        self.assertEqual(feed_links("", f'</style.css>; rel=preload; as=style , <{f}> ;REL = "alternate IQAMAH"'), [f])
        # "<...>" inside a quoted value is not a link.
        self.assertEqual(feed_links("", '</a.css>; rel=preload; title="x, <https://evil.example/f.json>; rel=iqamah"'), [])
        self.assertEqual(feed_links("", '</a.css>; title="say \\"hi\\", <https://evil.example/f.json>; rel=iqamah"; rel=x'), [])
        # Only the first rel of a link counts.
        self.assertEqual(feed_links("", f"<{f}>; rel=preload; rel=iqamah"), [])
        self.assertEqual(feed_links("", f'<{f}>; rel="iqamah'), [])
        self.assertEqual(feed_links("", f"<{f}>;\ufeffrel=iqamah"), [])

    def test_feed_links_take_linear_time(self) -> None:
        link = '<link rel="iqamah" href="https://a.example/f.json">'
        for html, header in [("<!--" * 100_000 + link, ""), ("<link" * 100_000, ""), ("<link " + "a=b " * 100_000, ""),
                             ("", "<" * 200_000), ("", "<a>" + "; x" * 100_000),
                             ("<script>" + "<!--<script>" * 100_000, ""), ("<title>" + "</titl" * 100_000, ""),
                             ('<link a="' + '" a="' * 100_000, ""), ("", '<a>; x="' + '\\"' * 100_000),
                             ("", "<a>" + "; " * 500_000)]:
            started = time.monotonic()
            feed_links(html, header)
            self.assertLess(time.monotonic() - started, 2, (html[:20], header[:20]))


if __name__ == "__main__":
    unittest.main()
