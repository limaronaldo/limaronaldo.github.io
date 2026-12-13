"""Serve only a staged site on loopback for the browser checks."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from os import environ
from pathlib import Path
from urllib.parse import urlsplit


class PreviewServer(ThreadingHTTPServer):
    # Simultaneous cold browser contexts can exceed the stdlib default backlog.
    request_queue_size = 128


if __name__ == "__main__":
    site = Path(environ["SITE_DIR"])
    base = urlsplit(environ["BASE_URL"])
    if base.scheme != "http" or base.hostname != "127.0.0.1" or not base.port:
        raise SystemExit("Use http://127.0.0.1:PORT as BASE_URL")
    if not site.is_absolute() or not (site / "index.html").is_file() or (site / "_src").exists():
        raise SystemExit("SITE_DIR must be the absolute path to the staged site")
    handler = partial(SimpleHTTPRequestHandler, directory=str(site))
    with PreviewServer(("127.0.0.1", base.port), handler) as server:
        server.serve_forever()
