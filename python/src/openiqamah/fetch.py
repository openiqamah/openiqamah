"""
Fetching a feed from a URL someone else chose, as SPEC 5.2 requires (rule ssrf).

- HTTPS only, without credentials in the URL.
- Every address the host resolves to must be public; the connection goes to the address that was checked, so a
  second DNS answer can't point it elsewhere (DNS rebinding).
- Redirects are followed by hand, at most 3, each checked the same way.
- At most 1 MiB after decoding, and 10 seconds in all.

Proxy settings (HTTPS_PROXY) are ignored on purpose: a proxy would resolve the host itself, after the check.
"""

from __future__ import annotations

import http.client
import ipaddress
import re
import socket
import ssl
import threading
import time
import zlib
from collections.abc import Callable
from dataclasses import dataclass, replace
from typing import Literal
from urllib.parse import SplitResult, quote, urljoin, urlsplit

from ._check import MAX_BYTES

__all__ = ["FetchError", "FetchResult", "FoundFeed", "feed_links", "fetch_feed", "find_feed", "is_public_address"]

USER_AGENT = "openiqamah (+https://openiqamah.org)"


class FetchError(Exception):
    """Why a fetch failed. `rule` is `ssrf` or `size-limit` when a rule refused it."""

    def __init__(self, message: str, rule: Literal["ssrf", "size-limit"] | None = None) -> None:
        super().__init__(message)
        self.rule = rule


@dataclass(frozen=True)
class FetchResult:
    url: str
    """The URL that was asked for. Keep fetching this one: never store a redirect's target (rule poll-given-url)."""
    final_url: str
    """The URL that answered, after redirects."""
    status: Literal[200, 304]
    """200, or 304 when the feed has not changed since `etag` or `last_modified`."""
    headers: dict[str, str]
    """Lower-case names; a header sent more than once is joined with ", "."""
    body: bytes
    """The decoded body; empty for 304."""


@dataclass(frozen=True)
class FoundFeed(FetchResult):
    via: Literal["well-known", "home-link"] = "well-known"
    """How the feed was found (SPEC 4.1). `url` is the URL to keep fetching: the well-known URL, or the link's target."""


# Addresses a feed may not be fetched from: everything that isn't the public internet.
_BLOCKED = [ipaddress.ip_network(n) for n in (
    "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24",
    "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24",
    "224.0.0.0/4", "240.0.0.0/4",
    "::/128", "::1/128", "::/96", "64:ff9b:1::/48", "100::/64", "2001::/23", "2001:db8::/32", "3fff::/20", "fc00::/7",
    "fe80::/10", "fec0::/10", "ff00::/8",
)]
_NAT64 = ipaddress.ip_network("64:ff9b::/96")
_GLOBAL_UNICAST = ipaddress.ip_network("2000::/3")


def is_public_address(address: str) -> bool:
    """Whether an IP address is on the public internet. IPv6 addresses that carry an IPv4 one are judged by it."""
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    if any(ip in n for n in _BLOCKED if n.version == ip.version):
        return False
    if isinstance(ip, ipaddress.IPv4Address):
        return True
    # IPv4-mapped (::ffff:a.b.c.d), NAT64 (64:ff9b::a.b.c.d) and 6to4 (2002:a.b.c.d::): the IPv4 address is reached.
    if ip.ipv4_mapped:
        return is_public_address(str(ip.ipv4_mapped))
    if ip in _NAT64:
        return is_public_address(str(ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF)))
    if ip.sixtofour:
        return is_public_address(str(ip.sixtofour))
    return ip in _GLOBAL_UNICAST


def _check_url(text: str, base: str | None = None) -> SplitResult:
    """Checks a URL, or a redirect's Location resolved against `base`."""
    try:
        text = urljoin(base, text) if base is not None else text
        text.encode("utf-8")  # refuses lone surrogates, as from &#xD800; in a home page link
        url = urlsplit(text)
        host, _ = url.hostname, url.port  # .port raises for a port that isn't a number from 0 to 65535
    except ValueError:  # UnicodeError is one
        raise FetchError(f"Not a URL: {text!r}") from None
    if url.scheme.lower() != "https":
        raise FetchError(f"Only https:// URLs can be fetched, not {url.scheme or text}", "ssrf")
    if url.username is not None or url.password is not None:
        raise FetchError("A URL with a user name or password is refused.", "ssrf")
    if not host or any(c in host for c in "%\\") or any(ord(c) <= 0x20 or 0x7F <= ord(c) <= 0x9F for c in host):
        # No zone IDs, and no control characters: some libraries cut a host name at a NUL.
        raise FetchError(f"Not a host name: {host!r}")
    return url


# Characters that IDNA 2003, which Python uses, maps differently from browsers and the JavaScript library (UTS 46):
# the same URL would reach another host than they do, and the feed would speak for the wrong one (SPEC 4.4).
_IDNA_DEVIATIONS = "\u00df\u1e9e\u03c2\u200c\u200d"


def _ascii_host(url: SplitResult) -> str:
    host = url.hostname or ""
    if any(c in host for c in _IDNA_DEVIATIONS):
        raise FetchError(f"The host name {host!r} has a character that programs read in different ways (IDNA).")
    try:
        return host if host.isascii() else host.encode("idna").decode("ascii")
    except UnicodeError:
        raise FetchError(f"Not a host name: {host}") from None


def _system_resolve(host: str) -> list[str]:
    return [str(info[4][0]) for info in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)]


class _Deadline:
    def __init__(self, seconds: float) -> None:
        self.seconds = seconds
        self.end = time.monotonic() + seconds

    def left(self) -> float:
        left = self.end - time.monotonic()
        if left <= 0:
            raise self.error()
        return left

    def error(self) -> FetchError:
        return FetchError(f"No complete answer within {self.seconds:g} seconds.", "ssrf")


def _resolve(resolve: Callable[[str], list[str]], host: str, deadline: _Deadline) -> list[str]:
    """
    Runs the resolver in a daemon thread, so that a slow DNS server can't outlast the deadline, nor keep the program
    from exiting.
    """
    outcome: list[object] = []

    def run() -> None:
        try:
            outcome.append(list(resolve(host)))
        except BaseException as e:  # noqa: BLE001 -- handed to the calling thread
            outcome.append(e)

    thread = threading.Thread(target=run, daemon=True)
    thread.start()
    thread.join(deadline.left())
    if not outcome:
        raise deadline.error()
    if isinstance(outcome[0], (OSError, ValueError)):  # ValueError: the idna codec refuses the name
        raise FetchError(f"{host} could not be resolved: {outcome[0]}") from None
    if isinstance(outcome[0], BaseException):
        raise outcome[0]
    return outcome[0]  # type: ignore[return-value]


class _PinnedConnection(http.client.HTTPSConnection):
    """Connects to the address that was checked; TLS still verifies the certificate for the URL's host name."""

    def __init__(self, host: str, port: int, address: str, context: ssl.SSLContext, timeout: float,
                 expired: threading.Event) -> None:
        super().__init__(host, port, timeout=timeout, context=context)
        self._address = address
        self._tls = context
        self._expired = expired
        self.handle: socket.socket | None = None
        """A second handle on the connection's socket, to end it at the deadline: getresponse() may close the first."""

    def connect(self) -> None:
        raw = socket.create_connection((self._address, self.port), self.timeout)
        try:
            self.handle = raw.dup()
            # The watchdog sets `expired` before it looks for `handle`: if it fired before `handle` was set, stop here.
            if self._expired.is_set():
                raise OSError("the deadline passed while connecting")
            self.sock = self._tls.wrap_socket(raw, server_hostname=self.host)
        except BaseException:
            raw.close()
            raise


@dataclass
class _Response:
    status: int
    headers: dict[str, str]
    body: bytes = b""


def _decoder(encoding: str) -> zlib._Decompress | None:
    if encoding in ("gzip", "x-gzip"):
        return zlib.decompressobj(wbits=31)
    if encoding == "deflate":
        return zlib.decompressobj(wbits=15)
    if encoding == "identity":
        return None
    raise FetchError(f"Unknown Content-Encoding: {encoding}")


def _read_body(response: http.client.HTTPResponse, encoding: str, max_bytes: int, deadline: _Deadline) -> bytes:
    decoder = _decoder(encoding)
    chunks: list[bytes] = []
    size = 0

    def keep(data: bytes) -> None:
        nonlocal size
        size += len(data)
        if size > max_bytes:
            raise FetchError(f"The feed is larger than {max_bytes} bytes.", "size-limit")
        chunks.append(data)

    while True:
        deadline.left()
        raw = response.read1(65536)
        if not raw:
            break
        if decoder is None:
            keep(raw)
            continue
        while raw:
            # Decompress at most one byte past the limit at a time, so a small bomb can't fill memory.
            keep(decoder.decompress(raw, max_bytes - size + 1))
            raw = decoder.unconsumed_tail
            if not raw and decoder.eof and decoder.unused_data:
                if encoding == "deflate":
                    raise FetchError("Reading the feed failed: there is data after the deflate stream.")
                raw, decoder = decoder.unused_data, _decoder(encoding)  # gzip allows several members, one after another
                assert decoder is not None
    if response.length:  # bytes the Content-Length promised that never came
        raise FetchError("Reading the feed failed: the body ends before its Content-Length.")
    if decoder is not None:
        keep(decoder.flush())
        if not decoder.eof:
            raise FetchError(f"Reading the feed failed: the {encoding} data ends early.")
    return b"".join(chunks)


def _get(url: SplitResult, host: str, address: str, options: _Options, deadline: _Deadline, max_bytes: int,
         accept: str) -> _Response:
    expired = threading.Event()
    connection: _PinnedConnection | None = None

    def stop() -> None:
        expired.set()
        if connection is not None and connection.handle is not None:
            try:
                connection.handle.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass

    # A watchdog ends the connection at the deadline, however slowly the server sends.
    watchdog = threading.Timer(deadline.left(), stop)
    watchdog.daemon = True
    watchdog.start()
    try:
        target = quote(url.path or "/", safe="!$%&'()*+,/:;=@~") + (f"?{quote(url.query, safe='!$%&()*+,/:;=?@~')}" if url.query else "")
        headers = {"Accept": accept, "Accept-Encoding": "gzip, deflate", "User-Agent": options.user_agent}
        if options.etag:
            headers["If-None-Match"] = options.etag
        if options.last_modified:
            headers["If-Modified-Since"] = options.last_modified
        connection = _PinnedConnection(host, url.port or 443, address, options.context, deadline.left(), expired)
        connection.request("GET", target, headers=headers)
        response = connection.getresponse()
        names = {name.lower() for name in response.headers}
        found = {name: ", ".join(response.headers.get_all(name, [])) for name in names}
        if response.status != 200:
            return _Response(response.status, found)
        encoding = found.get("content-encoding", "identity").strip().lower()
        body = _read_body(response, encoding, max_bytes, deadline)
        # Ending the connection can look like the end of a body sent without a length: it is not.
        if expired.is_set():
            raise deadline.error()
        return _Response(200, found, body)
    except FetchError:
        if expired.is_set():
            raise deadline.error() from None  # the deadline, rather than what it caused, is the reason
        raise
    except (OSError, ValueError, http.client.HTTPException, zlib.error) as e:
        if expired.is_set():
            raise deadline.error() from None
        raise FetchError(f"Fetching {url.geturl()} failed: {e}") from None
    finally:
        watchdog.cancel()
        watchdog.join()  # so that it can't act on a socket closed below
        if connection is not None:
            connection.close()
            if connection.handle is not None:
                connection.handle.close()


@dataclass(frozen=True)
class _Options:
    timeout: float
    max_redirects: int
    max_bytes: int
    etag: str | None
    last_modified: str | None
    user_agent: str
    resolve: Callable[[str], list[str]]
    is_allowed: Callable[[str], bool]
    context: ssl.SSLContext


def fetch_feed(
    url: str,
    *,
    timeout: float = 10.0,
    max_redirects: int = 3,
    max_bytes: int = MAX_BYTES,
    etag: str | None = None,
    last_modified: str | None = None,
    user_agent: str = USER_AGENT,
    accept: str = "application/json",
    resolve: Callable[[str], list[str]] | None = None,
    is_allowed: Callable[[str], bool] | None = None,
    ca: str | None = None,
) -> FetchResult:
    """
    Fetches a feed safely. Raises FetchError for anything but a 200 (or a 304 for a conditional request).

    `etag` and `last_modified` come from an earlier response, for a conditional request. `resolve`, `is_allowed` and
    `ca` (PEM certificates to trust instead of the system's) are for tests.
    """
    options = _Options(timeout, max_redirects, max_bytes, etag, last_modified, user_agent,
                       resolve or _system_resolve, is_allowed or is_public_address,
                       ssl.create_default_context(cadata=ca) if ca else ssl.create_default_context())
    return _fetch(url, options, accept, max_bytes)


def _fetch(url_text: str, options: _Options, accept: str, max_bytes: int) -> FetchResult:
    deadline = _Deadline(options.timeout)
    url = _check_url(url_text)
    redirects = 0
    while True:
        host = _ascii_host(url)
        try:
            ipaddress.ip_address(host)
            addresses = [host]
        except ValueError:
            addresses = _resolve(options.resolve, host, deadline)
        if not addresses:
            raise FetchError(f"{host} has no address.")
        refused = next((a for a in addresses if not options.is_allowed(a)), None)
        if refused is not None:
            raise FetchError(f"{host} resolves to {refused}, which is not a public address.", "ssrf")
        response = _get(url, host, addresses[0], options, deadline, max_bytes, accept)
        if response.status in (301, 302, 303, 307, 308):
            if redirects >= options.max_redirects:
                raise FetchError("Too many redirects.", "ssrf")
            location = response.headers.get("location")
            if not location:
                raise FetchError(f"A {response.status} redirect without a Location.")
            url = _check_url(location, base=url.geturl())
            redirects += 1
            continue
        if response.status not in (200, 304):
            raise FetchError(f"{url.geturl()} answered {response.status}.")
        return FetchResult(url_text, url.geturl(), response.status, response.headers, response.body)  # type: ignore[arg-type]


# Each pattern stops at the next "<", so that no input makes it scan the rest of the page from every start.
_LINK_HEADER = re.compile(r"<([^<>]*)>((?:\s*;\s*[^;,]*)*)")
_REL_PARAMETER = re.compile(r';\s*rel\s*=\s*(?:"([^"]*)"|([^\s;,"]+))', re.IGNORECASE)
_HEAD_END = re.compile(r"</head\s*>", re.IGNORECASE)
_LINK_TAG = re.compile(r"<link\b([^<>]*)>", re.IGNORECASE)
_ATTRIBUTE = re.compile(r"""([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+)))?""")
_ENTITY = re.compile(r"&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|(amp|quot|apos|lt|gt));", re.IGNORECASE)
_NAMED = {"amp": "&", "quot": '"', "apos": "'", "lt": "<", "gt": ">"}


def _has_iqamah(rel: str) -> bool:
    return "iqamah" in rel.lower().split()


def _decode_entities(text: str) -> str:
    def one(m: re.Match[str]) -> str:
        if m[1] or m[2]:
            code = int(m[1], 10) if m[1] else int(m[2], 16)
            return chr(code) if 0 < code <= 0x10FFFF else m[0]
        return _NAMED[m[3].lower()]
    return _ENTITY.sub(one, text)


def _without_comments(html: str) -> str:
    """The text outside HTML comments. A comment that is never closed runs to the end, as in a browser."""
    kept: list[str] = []
    i = 0
    while (start := html.find("<!--", i)) >= 0:
        kept.append(html[i:start])
        end = html.find("-->", start + 4)
        if end < 0:
            return "".join(kept)
        i = end + 3
    kept.append(html[i:])
    return "".join(kept)


def feed_links(html: str, link_header: str | None = None) -> list[str]:
    """A home page's feed links (SPEC 2.2): `Link` headers and `<link>` elements whose rel includes `iqamah`."""
    found: list[str] = []
    for m in _LINK_HEADER.finditer(link_header or ""):
        rel = _REL_PARAMETER.search(m[2] or "")
        if rel and _has_iqamah(rel[1] if rel[1] is not None else rel[2]):
            found.append(m[1])
    head = _HEAD_END.split(_without_comments(html), 1)[0]
    for tag in _LINK_TAG.finditer(head):
        attributes: dict[str, str] = {}
        for a in _ATTRIBUTE.finditer(tag[1]):
            value = next((v for v in (a[2], a[3], a[4]) if v is not None), "")
            attributes.setdefault(a[1].lower(), _decode_entities(value))
        if _has_iqamah(attributes.get("rel", "")) and "href" in attributes:
            found.append(attributes["href"])
    return list(dict.fromkeys(u.strip() for u in found))


def _is_json_object(body: bytes) -> bool:
    """Whether a body starts like a JSON object: `{`, after any whitespace or byte order mark."""
    return body.removeprefix(b"\xef\xbb\xbf").lstrip(b" \t\r\n")[:1] == b"{"


def find_feed(website: str, **options) -> FoundFeed:  # type: ignore[no-untyped-def]
    """
    Finds the feed of a masjid's website as SPEC 4.1 says: its well-known URL, or else the one feed its home page links
    to. The feed found this way speaks for that website (4.4). Takes `fetch_feed`'s options. Raises FetchError when
    there is none.
    """
    url = _check_url(website)
    origin = f"https://{url.netloc}"
    try:
        found = fetch_feed(f"{origin}/.well-known/iqamah.json", **options)
        # Some hosts answer every path with an HTML page: that is not a feed, so look for a home page link instead.
        if found.status == 304 or _is_json_object(found.body):
            return FoundFeed(**vars(found), via="well-known")
    except FetchError as e:
        # A feed that is there but too large is still the feed, and is rejected (rule size-limit).
        if e.rule:
            raise
    try:
        # A home page may be larger than a feed; only its <head> matters.
        home = fetch_feed(f"{origin}/", **{**options, "accept": "text/html",
                                           "max_bytes": 4 * options.get("max_bytes", MAX_BYTES)})
    except FetchError as e:
        raise FetchError(f"No feed at {origin}/.well-known/iqamah.json, and the home page could not be read: {e}") from None
    links = feed_links(home.body.decode("utf-8", "replace"), home.headers.get("link"))
    if not links:
        raise FetchError(f'No feed at {origin}/.well-known/iqamah.json, and the home page has no rel="iqamah" link.')
    if len(links) > 1:
        raise FetchError(f"The home page links to {len(links)} feeds, so all are ignored (rule home-link).")
    if not links[0].lower().startswith("https://"):
        raise FetchError(f"The home page links to {links[0]}, which is not an absolute https:// URL (rule home-link).")
    return FoundFeed(**vars(fetch_feed(links[0], **options)), via="home-link")
