"""Static dev server with caching disabled, so edited JS modules always reload."""
import http.server, os, sys

class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

class Server(http.server.ThreadingHTTPServer):
    # The default is 5. A page loads about 50 files at once, so some were dropped and it stayed blank.
    request_queue_size = 128

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
Server(('127.0.0.1', port), NoCache).serve_forever()
