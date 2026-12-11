"""Small local static server that measures production-like gzip transfer sizes."""
import argparse
import gzip
import io
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class GzipStaticHandler(SimpleHTTPRequestHandler):
    def send_head(self):
        path = self.translate_path(self.path)
        content_type = self.guess_type(path)
        compressible = (
            content_type.startswith('text/')
            or content_type in (
                'application/javascript',
                'application/json',
                'application/manifest+json',
                'image/svg+xml',
            )
        )
        accepts_gzip = 'gzip' in self.headers.get('Accept-Encoding', '').lower()
        if os.path.isfile(path) and compressible and accepts_gzip:
            with open(path, 'rb') as file:
                body = gzip.compress(file.read(), compresslevel=6, mtime=0)
            self.send_response(200)
            self.send_header('Content-type', content_type)
            self.send_header('Content-Encoding', 'gzip')
            self.send_header('Vary', 'Accept-Encoding')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            return io.BytesIO(body)
        return super().send_head()

    def log_message(self, fmt, *args):
        pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('port', type=int)
    parser.add_argument('--host', default='127.0.0.1')
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), GzipStaticHandler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
