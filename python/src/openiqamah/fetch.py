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

import errno
import http.client
import ipaddress
import re
import socket
import ssl
import threading
import unicodedata
import time
import zlib
from collections.abc import Callable
from dataclasses import dataclass, replace
from typing import Literal
from urllib.parse import SplitResult, quote, urljoin, urlsplit

from ._check import MAX_BYTES

__all__ = ["FetchError", "FetchResult", "FoundFeed", "NoFeedError", "feed_links", "fetch_feed", "find_feed",
           "is_public_address"]

USER_AGENT = "openiqamah (+https://openiqamah.org)"


class FetchError(Exception):
    """
    Why a fetch failed. `rule` is `ssrf` or `size-limit` when a rule refused it. `status` is the HTTP status of the
    final response, when it was not 200 (or 304).
    """

    def __init__(self, message: str, rule: Literal["ssrf", "size-limit"] | None = None, status: int | None = None) -> None:
        super().__init__(message)
        self.rule = rule
        self.status = status
        self._start = b""
        """How a body that was too large started, to tell a feed from a page (find_feed)."""
        self._unreachable = False
        """The address could not be connected to at all: the host's next address is tried."""


class NoFeedError(FetchError):
    """
    From `find_feed`: the website answered, and it has no feed (SPEC 4.1). Any other FetchError is a fetch that
    failed, which says nothing about whether there is a feed.
    """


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


_C0_OR_SPACE = "".join(map(chr, range(0x21)))
_HOST_NAME = re.compile(r"[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.?\Z")


def _check_url(text: str, base: str | None = None) -> SplitResult:
    """
    Checks a URL, or a redirect's Location resolved against `base`. Where Python's urllib reads a URL differently from
    browsers and the JavaScript library (WHATWG URL), it is brought in line or refused: the same text must not lead to
    two different places.
    """
    # Spaces and controls around a URL are dropped, and tabs and line breaks anywhere in it.
    text = text.strip(_C0_OR_SPACE).translate({0x09: None, 0x0A: None, 0x0D: None})
    try:
        if "\\" in re.split("[?#]", text, maxsplit=1)[0]:
            raise ValueError("a backslash, which browsers read as a slash")
        text = urljoin(base, text) if base is not None else text
        text.encode("utf-8")  # refuses lone surrogates, as from &#xD800; in a home page link
        url = urlsplit(text)
        host, _ = url.hostname, url.port  # .port raises for a port that isn't a number from 0 to 65535
    except ValueError:  # UnicodeError is one
        raise FetchError(f"Not a URL: {text!r}") from None
    if not url.scheme:
        raise FetchError(f"Not a URL: {text!r}")
    if url.scheme.lower() != "https":
        raise FetchError(f"Only https:// URLs can be fetched, not {url.scheme}:", "ssrf")
    if url.username or url.password:
        raise FetchError("A URL with a user name or password is refused.", "ssrf")
    if not host or any(c in host for c in "%\\") or any(ord(c) <= 0x20 or 0x7F <= ord(c) <= 0x9F for c in host):
        # No zone IDs, and no control characters: some libraries cut a host name at a NUL.
        raise FetchError(f"Not a host name: {host!r}")
    return url._replace(path=_path(url.path))


def _path(path: str) -> str:
    """The path as browsers send it: "." and ".." segments are resolved, also when written %2e."""
    segments = path.split("/")[1:]
    kept: list[str] = []
    for k, segment in enumerate(segments):
        dots = segment.lower().replace("%2e", ".")
        if dots == "..":
            if kept:
                kept.pop()
        elif dots != ".":
            kept.append(segment)
            continue
        if k == len(segments) - 1:
            kept.append("")
    return "/" + "/".join(kept)


# Python maps a host name that is not ASCII with IDNA 2003; browsers and the JavaScript library use UTS 46. Where the
# two differ, the same URL would reach another host than it does for them, and the feed would speak for the wrong one
# (SPEC 4.4). Such a host name is refused: it can be given in its ASCII form (xn--...) instead.
_IDNA_DEVIATIONS = "\u00df\u1e9e\u03c2\u200c\u200d"
_DOTS = ".\u3002\uff0e\uff61"


def _ascii_host(url: SplitResult) -> str:
    host = url.hostname or ""
    if not host.isascii():
        differs = (
            any(c in host for c in _IDNA_DEVIATIONS)
            # A character newer than IDNA 2003 knows: it is passed through as it is, where UTS 46 maps or refuses it.
            or any(unicodedata.ucd_3_2_0.category(c) == "Cn" for c in host)
        )
        try:
            mapped = host.encode("idna").decode("ascii")
        except UnicodeError:
            raise FetchError(f"Not a host name: {host!r}") from None
        # A character that becomes text with a "." in it, such as U+2024, would add a label.
        if differs or mapped.count(".") != sum(host.count(c) for c in _DOTS):
            raise FetchError(f"The host name {host!r} has a character that programs read in different ways (IDNA): "
                             "write it in its ASCII form (xn--...).")
        host = mapped
    if ":" in host:  # an IPv6 address
        try:
            ipaddress.IPv6Address(host)
        except ValueError:
            raise FetchError(f"Not a host name: {host!r}") from None
    elif not _HOST_NAME.match(host.lower()):
        # The mapping can make characters that no host name has, such as "/" from U+2100.
        raise FetchError(f"Not a host name: {host!r}")
    return host.lower()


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
            # A host name may end with a dot; the name in its certificate does not.
            self.sock = self._tls.wrap_socket(raw, server_hostname=self.host.removesuffix("."))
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
            too_large = FetchError(f"The feed is larger than {max_bytes} bytes.", "size-limit")
            too_large._start = (chunks[0] if chunks else data)[:64]
            raise too_large
        chunks.append(data)

    done = False
    while not done:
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
                rest = decoder.unused_data
                # As Node.js reads them: data after a deflate stream is ignored, and so is zero padding after gzip.
                if encoding == "deflate" or rest[:1] == b"\x00":
                    done = True
                    break
                raw, decoder = rest, _decoder(encoding)  # gzip allows several members, one after another
                assert decoder is not None
    if response.length and not done:  # bytes the Content-Length promised that never came
        raise FetchError("Reading the feed failed: the body ends before its Content-Length.")
    if decoder is not None:
        keep(decoder.flush())
        if not decoder.eof:
            raise FetchError(f"Reading the feed failed: the {encoding} data ends early.")
    return b"".join(chunks)


# Sent twice, only the first of each of these counts, as in Node.js; other headers are joined with ", ".
_FIRST_ONLY = frozenset((
    "age", "authorization", "content-length", "content-type", "etag", "expires", "from", "host", "if-modified-since",
    "if-unmodified-since", "last-modified", "location", "max-forwards", "proxy-authorization", "referer",
    "retry-after", "server", "user-agent",
))
_UNREACHABLE = frozenset((errno.ECONNREFUSED, errno.ENETUNREACH, errno.EHOSTUNREACH, errno.EADDRNOTAVAIL))


def _get(url: SplitResult, host: str, address: str, options: _Options, deadline: _Deadline, max_bytes: int,
         accept: str) -> _Response:
    expired = threading.Event()
    connection: _PinnedConnection | None = None
    response: http.client.HTTPResponse | None = None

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
        # http.client takes 103 Early Hints, and other interim answers, for the answer itself: read on to the real one.
        for _ in range(5):
            if not 101 < response.status < 200:
                break
            response.headers = response.msg = None  # type: ignore[assignment]
            response.begin()
        # http.client reads on past a header line it can't parse, losing the headers after it, and takes the first of
        # two Content-Length headers. Node.js refuses both, and so does this.
        if response.headers.defects or response.headers.get_payload():
            raise FetchError(f"Fetching {url.geturl()} failed: the response headers are malformed.")
        if len(response.headers.get_all("content-length", [])) > 1:
            raise FetchError(f"Fetching {url.geturl()} failed: the response has two Content-Length headers.")
        found = {}
        for name in {name.lower() for name in response.headers}:
            values = response.headers.get_all(name, [])
            found[name] = values[0] if name in _FIRST_ONLY else ", ".join(values)
        if response.status != 200:
            return _Response(response.status, found)
        encoding = found.get("content-encoding", "identity").strip(" \t").lower()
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
        # A socket's own timeout is set from the deadline, and can fire a moment before the watchdog does.
        if expired.is_set() or isinstance(e, TimeoutError) or time.monotonic() >= deadline.end:
            raise deadline.error() from None
        failed = FetchError(f"Fetching {url.geturl()} failed: {e}")
        failed._unreachable = isinstance(e, OSError) and e.errno in _UNREACHABLE
        raise failed from None
    finally:
        watchdog.cancel()
        watchdog.join()  # so that it can't act on a socket closed below
        if response is not None:
            response.close()  # a body that was not read to its end keeps the socket open otherwise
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
        # Every address was checked. One that can't be connected to at all, as IPv6 on a network without it, is skipped.
        for k, address in enumerate(addresses):
            try:
                response = _get(url, host, address, options, deadline, max_bytes, accept)
                break
            except FetchError as e:
                if not e._unreachable or k == len(addresses) - 1:
                    raise
        if response.status in (301, 302, 303, 307, 308):
            if redirects >= options.max_redirects:
                raise FetchError("Too many redirects.", "ssrf")
            location = response.headers.get("location")
            if not location:
                raise FetchError(f"A {response.status} redirect without a Location.")
            url = _check_url(location, base=url.geturl())
            redirects += 1
            continue
        if response.status == 304 and not options.etag and not options.last_modified:
            raise FetchError(f"{url.geturl()} answered 304 to a request that did not ask whether the feed had changed.")
        if response.status not in (200, 304):
            raise FetchError(f"{url.geturl()} answered {response.status}.", status=response.status)
        return FetchResult(url_text, url.geturl(), response.status, response.headers, response.body)  # type: ignore[arg-type]


_SPACE = "\t\n\f\r "
_LOWER = str.maketrans("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz")
_SPACES = re.compile(r"[\t\n\f\r ]+")
_LETTER = re.compile(r"[A-Za-z]")
_COMMENT_END = re.compile(r"--!?>")
_SCRIPT_TOKEN = re.compile(r"<!--|-->|</?script[\t\n\f\r />]", re.IGNORECASE | re.ASCII)
_ENTITY = re.compile(r"&(?:#([0-9]{1,8})|#[xX]([0-9a-fA-F]{1,8})|(amp|quot|apos|lt|gt));", re.ASCII)
_NAMED = {"amp": "&", "quot": '"', "apos": "'", "lt": "<", "gt": ">"}
# Elements that can be in <head>. The first tag of any other element, or text, starts the body.
_HEAD_VOID = ("html", "head", "base", "basefont", "bgsound", "link", "meta")
# Their contents are text, not elements: read up to their end tag.
_HEAD_TEXT = {name: re.compile(rf"</{name}[\t\n\f\r />]", re.IGNORECASE | re.ASCII)
              for name in ("title", "style", "noscript", "noframes")}


def _lower(text: str) -> str:
    """Lower case for the letters A to Z only, as HTML and HTTP compare names: str.lower() also turns a Kelvin sign into k."""
    return text.translate(_LOWER)


def _has_iqamah(rel: str) -> bool:
    return "iqamah" in _SPACES.split(_lower(rel))


def _decode_entities(text: str) -> str:
    def one(m: re.Match[str]) -> str:
        if m[3]:
            return _NAMED[m[3]]
        code = int(m[1], 10) if m[1] else int(m[2], 16)
        # As in HTML: no character for 0, a surrogate or a number past the last code point.
        return chr(code) if 0 < code <= 0x10FFFF and not 0xD800 <= code <= 0xDFFF else "�"
    return _ENTITY.sub(one, text)


def feed_links(html: str, link_header: str | None = None) -> list[str]:
    """
    A home page's feed links (SPEC 4.1, rule home-link-parse): the targets of `Link` headers and of `<link>` elements
    in the page's head whose rel includes `iqamah`, each once. HTML is read as a browser's parser builds it: a `<link>`
    in the body, or in the text of a script, a style or a comment, is not a link.
    """
    found: list[str] = []
    for target, rel in _header_links(link_header or ""):
        if rel is not None and _has_iqamah(rel):
            found.append(target)
    for attributes in _head_links(html):
        if "href" in attributes and _has_iqamah(attributes.get("rel", "")):
            found.append(attributes["href"])
    return list(dict.fromkeys(u.strip(_SPACE) for u in found))


def _header_links(header: str) -> list[tuple[str, str | None]]:
    """The links of a `Link` header (RFC 8288), each with its first `rel`. Stops at the first thing that is not a link."""
    links: list[tuple[str, str | None]] = []
    n = len(header)
    i = 0

    def space() -> None:
        nonlocal i
        while i < n and header[i] in " \t":
            i += 1

    while True:
        space()
        while i < n and header[i] == ",":
            i += 1
            space()
        if i >= n or header[i] != "<":
            return links
        close = header.find(">", i + 1)
        if close < 0:
            return links
        target = header[i + 1:close]
        i = close + 1
        rel: str | None = None
        space()
        while i < n and header[i] == ";":
            i += 1
            space()
            start = i
            while i < n and header[i] not in ";,= \t":
                i += 1
            name = _lower(header[start:i])
            space()
            value = ""
            if i < n and header[i] == "=":
                i += 1
                space()
                if i < n and header[i] == '"':
                    # A quoted value can hold commas and semicolons, and "<...>" that is not a link.
                    i += 1
                    parts: list[str] = []
                    while i < n and header[i] != '"':
                        if header[i] == "\\" and i + 1 < n:
                            i += 1
                        parts.append(header[i])
                        i += 1
                    if i >= n:
                        return links
                    i += 1
                    value = "".join(parts)
                else:
                    start = i
                    while i < n and header[i] not in ";, \t":
                        i += 1
                    value = header[start:i]
            if name == "rel" and rel is None:
                rel = value
            space()
        links.append((target, rel))
        if i < n and header[i] != ",":
            return links


def _head_links(html: str) -> list[dict[str, str]]:
    """The attributes of each `<link>` element in the head of a page, as the HTML parser of a browser finds them."""
    links: list[dict[str, str]] = []
    n = len(html)
    i = 1 if html[:1] == "﻿" else 0
    while i < n:
        c = html[i]
        if c != "<":
            if c not in _SPACE:
                break  # text: the body has started
            i += 1
        elif html.startswith("<!--", i):
            if html.startswith(">", i + 4):
                i += 5
            elif html.startswith("->", i + 4):
                i += 6
            else:
                end = _COMMENT_END.search(html, i + 4)
                if not end:
                    break  # a comment that is never closed runs to the end
                i = end.end()
        elif html[i + 1:i + 2] in ("!", "?") or (html[i + 1:i + 2] == "/" and not _LETTER.match(html[i + 2:i + 3])):
            # A doctype, or what the parser treats as a comment: up to the next ">".
            close = html.find(">", i + 2)
            if close < 0:
                break
            i = close + 1
        else:
            closing = html[i + 1:i + 2] == "/"
            start = i + (2 if closing else 1)
            if not _LETTER.match(html[start:start + 1]):
                break  # "<" that starts no tag is text
            tag = _read_tag(html, start)
            if tag is None:
                break  # the page ends inside a tag
            name, attributes, i = tag
            if closing:
                if name in ("body", "html", "br"):
                    break
            elif name == "link":
                links.append(attributes)
            elif name == "script":
                i = _script_end(html, i)
            elif name in _HEAD_TEXT:
                end = _HEAD_TEXT[name].search(html, i)
                if not end:
                    break
                i = end.start()  # its end tag is read next, and ignored
            elif name not in _HEAD_VOID:
                break  # <body>, <div>, <template> and so on: not in the head, or not read here
    return links


def _read_tag(html: str, i: int) -> tuple[str, dict[str, str], int] | None:
    """Reads a tag from its name, at `i`, to after its ">". None when the text ends first."""
    n = len(html)
    start = i
    while i < n and html[i] not in "\t\n\f\r />":
        i += 1
    name = _lower(html[start:i])
    attributes: dict[str, str] = {}
    while True:
        while i < n and html[i] in "\t\n\f\r /":
            i += 1
        if i >= n:
            return None
        if html[i] == ">":
            return name, attributes, i + 1
        start = i
        i += 1
        while i < n and html[i] not in "\t\n\f\r />=":
            i += 1
        attribute = _lower(html[start:i])
        while i < n and html[i] in _SPACE:
            i += 1
        value = ""
        if i < n and html[i] == "=":
            i += 1
            while i < n and html[i] in _SPACE:
                i += 1
            if i < n and html[i] in "\"'":
                close = html.find(html[i], i + 1)
                if close < 0:
                    return None
                value = html[i + 1:close]
                i = close + 1
            else:
                start = i
                while i < n and html[i] not in "\t\n\f\r >":
                    i += 1
                value = html[start:i]
        attributes.setdefault(attribute, _decode_entities(value))


def _script_end(html: str, i: int) -> int:
    """
    Where a script that starts at `i` ends: before its end tag, or at the end of the page. Inside "<!--" a script can
    hold "<script>" and "</script>" as text, as the HTML standard's script data states say.
    """
    state = "data"
    for m in _SCRIPT_TOKEN.finditer(html, i):
        text = m[0].lower()
        if text == "<!--":
            state = "escaped" if state == "data" else state
        elif text == "-->":
            state = "data"
        elif text.startswith("</"):
            if state != "double":
                return m.start()
            state = "escaped"
        elif state == "escaped":
            state = "double"
    return len(html)


def _is_json_object(body: bytes) -> bool:
    """Whether a body starts like a JSON object: `{`, after any whitespace or byte order mark."""
    return body.removeprefix(b"\xef\xbb\xbf").lstrip(b" \t\r\n")[:1] == b"{"


def _not_there(e: FetchError) -> bool:
    """Whether the answer means that there is nothing at the URL, rather than that the fetch failed (SPEC 4.1)."""
    if e.rule == "size-limit":
        return not _is_json_object(e._start)
    return e.status is not None and 400 <= e.status < 500 and e.status not in (408, 429)


def find_feed(website: str, **options) -> FoundFeed:  # type: ignore[no-untyped-def]
    """
    Finds the feed of a masjid's website as SPEC 4.1 says: its well-known URL, or else the one feed its home page links
    to. The feed found this way speaks for that website (4.4). Takes `fetch_feed`'s options.

    Raises NoFeedError when the website has no feed. Raises another FetchError when a fetch failed: the well-known URL
    answered with a server error or not at all, for example. That says nothing about the feed, and the home page is
    not read then (rule find-failed). `etag` and `last_modified` are sent with requests for the feed only.
    """
    url = _check_url(website)
    host = _ascii_host(url)
    origin = "https://" + (f"[{host}]" if ":" in host else host) + ("" if url.port in (None, 443) else f":{url.port}")
    well_known = f"{origin}/.well-known/iqamah.json"
    try:
        found = fetch_feed(well_known, **options)
        # Some hosts answer every path with an HTML page: that is not a feed, so look for a home page link instead.
        if found.status == 304 or _is_json_object(found.body):
            return FoundFeed(**vars(found), via="well-known")
    except FetchError as e:
        # A feed that is there but too large is still the feed, and is rejected (rule size-limit).
        if not _not_there(e):
            raise
    try:
        # A home page may be larger than a feed; only its <head> matters. It is not the feed: no etag is sent for it.
        plain = {k: v for k, v in options.items() if k not in ("etag", "last_modified")}
        home = fetch_feed(f"{origin}/", **{**plain, "accept": "text/html", "max_bytes": 4 * options.get("max_bytes", MAX_BYTES)})
    except FetchError as e:
        message = f"No feed at {well_known}, and the home page could not be read: {e}"
        if e.rule != "size-limit" and _not_there(e):
            raise NoFeedError(message) from None
        raise FetchError(message, e.rule, e.status) from None
    links = feed_links(home.body.decode("utf-8", "replace"), home.headers.get("link"))
    if not links:
        raise NoFeedError(f'No feed at {well_known}, and the home page has no rel="iqamah" link.')
    if len(links) > 1:
        raise NoFeedError(f"The home page links to {len(links)} feeds, so all are ignored (rule home-link).")
    if not _lower(links[0]).startswith("https://"):
        raise NoFeedError(f"The home page links to {links[0]}, which is not an absolute https:// URL (rule home-link).")
    return FoundFeed(**vars(fetch_feed(links[0], **options)), via="home-link")
