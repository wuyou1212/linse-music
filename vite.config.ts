import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Vite 开发环境无跨域代理中间件：
 * - POST /api/proxy: 代理所有音源/插件/元数据的 HTTP 请求，携带自定义 Referer/Cookie/User-Agent 并返回真实 set-cookie 数组
 * - GET  /api/proxy?url=...&referer=...&ua=...: 代理音视频与封面流，完整透传 Range / 206 Partial Content，保证网页试听可拖动进度
 */
function linseDevProxyPlugin(): Plugin {
  const handleProxy = async (req: IncomingMessage, res: ServerResponse) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');

    // 允许 CORS 预检
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    try {
      if (req.method === 'GET') {
        const targetUrl = reqUrl.searchParams.get('url');
        if (!targetUrl) {
          res.statusCode = 400;
          res.end('Missing url param');
          return;
        }
        const headers: Record<string, string> = {
          'User-Agent':
            reqUrl.searchParams.get('ua') ||
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        };
        const referer = reqUrl.searchParams.get('referer');
        if (referer) headers['Referer'] = referer;
        const cookie = reqUrl.searchParams.get('cookie');
        if (cookie) headers['Cookie'] = cookie;
        if (req.headers.range) headers['Range'] = String(req.headers.range);

        const upstream = await fetch(targetUrl, {
          method: 'GET',
          headers,
          redirect: 'follow',
        });

        res.statusCode = upstream.status;
        // 仅透传必要流式响应头，不转发可能因解压缩不一致引发 ERR_CONTENT_LENGTH_MISMATCH 的 content-length
        const passthroughHeaders = [
          'content-type',
          'content-range',
          'accept-ranges',
          'cache-control',
          'etag',
        ];
        for (const h of passthroughHeaders) {
          const val = upstream.headers.get(h);
          if (val) res.setHeader(h, val);
        }
        if (!upstream.body) {
          res.end();
          return;
        }
        // 流式转发音频或图片数据
        const nodeStream = Readable.fromWeb(upstream.body as never);
        nodeStream.on('error', () => {
          if (!res.writableEnded) res.end();
        });
        nodeStream.pipe(res);
        return;
      }

      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as {
          url?: string;
          method?: string;
          headers?: Record<string, string>;
          body?: string;
          responseType?: 'text' | 'base64';
          timeout?: number;
        };
        if (!payload.url) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Missing target url' }));
          return;
        }

        const outHeaders: Record<string, string> = {};
        if (payload.headers) {
          for (const [k, v] of Object.entries(payload.headers)) {
            if (v !== undefined && v !== null) outHeaders[k] = String(v);
          }
        }
        if (!Object.keys(outHeaders).some((k) => k.toLowerCase() === 'user-agent')) {
          outHeaders['User-Agent'] =
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), payload.timeout || 20000);

        try {
          const method = (payload.method || 'GET').toUpperCase();
          const upstream = await fetch(payload.url, {
            method,
            headers: outHeaders,
            body: method === 'GET' || method === 'HEAD' ? undefined : payload.body,
            redirect: 'follow',
            signal: controller.signal,
          });
          clearTimeout(timer);

          const rawBuf = Buffer.from(await upstream.arrayBuffer());
          const respHeaders: Record<string, string | string[]> = {};
          upstream.headers.forEach((value, key) => {
            respHeaders[key.toLowerCase()] = value;
          });
          // Node 22+ 支持 getSetCookie()
          const setCookies =
            typeof upstream.headers.getSetCookie === 'function'
              ? upstream.headers.getSetCookie()
              : [];
          if (setCookies.length > 0) {
            respHeaders['set-cookie'] = setCookies;
          }

          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              status: upstream.status,
              statusText: upstream.statusText,
              url: upstream.url,
              headers: respHeaders,
              body:
                payload.responseType === 'base64'
                  ? rawBuf.toString('base64')
                  : rawBuf.toString('utf8'),
            }),
          );
        } catch (err) {
          clearTimeout(timer);
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        }
        return;
      }

      res.statusCode = 405;
      res.end('Method not allowed');
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    }
  };

  return {
    name: 'linse-dev-proxy',
    configureServer(server) {
      server.middlewares.use('/api/proxy', (req, res) => {
        void handleProxy(req, res);
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/proxy', (req, res) => {
        void handleProxy(req, res);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), linseDevProxyPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    host: true,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
});
