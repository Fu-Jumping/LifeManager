// @vitest-environment node
import http from 'node:http';
import zlib from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import {
  fetchWithPinnedDns,
  hasEnvironmentProxyForUrl,
  isExplicitLocalOrLanHostname,
  readBoundedText,
  resolveAndAssertSafeUrl,
  resolveProxyConfigForUrl,
  shouldBypassProxyForHost,
} from './networkSafety';

describe('networkSafety (LLM-02 / LLM-03 / LLM-04 / LLM-25)', () => {
  it('LLM-02: detects HTTP/HTTPS/ALL proxy env vars while honoring NO_PROXY rules', () => {
    const env = {
      HTTPS_PROXY: 'http://127.0.0.1:7890',
      HTTP_PROXY: 'http://127.0.0.1:7890',
      NO_PROXY: 'localhost,.local,api.internal:8443',
    } as NodeJS.ProcessEnv;

    expect(hasEnvironmentProxyForUrl('https://api.openai.com/v1/responses', env)).toBe(true);
    expect(hasEnvironmentProxyForUrl('http://localhost:11434/v1', env)).toBe(false);
    expect(hasEnvironmentProxyForUrl('https://ollama.local/v1', env)).toBe(false);
    expect(hasEnvironmentProxyForUrl('https://api.internal:8443/v1', env)).toBe(false);
    expect(hasEnvironmentProxyForUrl('https://api.internal:443/v1', env)).toBe(true);
    expect(shouldBypassProxyForHost(new URL('https://api.example.com'), '*')).toBe(true);
  });

  it('LLM-02: resolves Electron PAC proxy strings and exposes netFetch only when available', async () => {
    const netFetchMock = vi.fn(async () => new Response('ok')) as unknown as typeof fetch;

    const proxied = await resolveProxyConfigForUrl('https://api.openai.com/v1', {
      env: {},
      electronResolveProxy: async () => 'PROXY 127.0.0.1:7890; DIRECT',
      electronNetFetch: netFetchMock,
    });
    expect(proxied.useProxy).toBe(true);
    expect(proxied.netFetch).toBe(netFetchMock);

    const direct = await resolveProxyConfigForUrl('https://api.openai.com/v1', {
      env: {},
      electronResolveProxy: async () => 'DIRECT',
      electronNetFetch: netFetchMock,
    });
    expect(direct.useProxy).toBe(false);
    expect(direct.netFetch).toBeUndefined();
  });

  it('LLM-03: times out or aborts hanging DNS lookups cleanly', async () => {
    const hangingLookup = () => new Promise<readonly { address: string }[]>(() => {});

    await expect(
      resolveAndAssertSafeUrl('https://slow-dns.example.com/v1', {
        mode: 'ai-provider',
        lookupHost: hangingLookup,
        timeoutMs: 30,
      }),
    ).rejects.toMatchObject({ name: 'TimeoutError' });

    const controller = new AbortController();
    const pending = resolveAndAssertSafeUrl('https://cancel-dns.example.com/v1', {
      mode: 'ai-provider',
      lookupHost: hangingLookup,
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('LLM-04: allows explicit local/LAN/Tailscale domains in ai-provider mode while blocking cloud metadata, public rebinding, and web-search private IPs', async () => {
    expect(isExplicitLocalOrLanHostname('ollama.local')).toBe(true);
    expect(isExplicitLocalOrLanHostname('vllm.lan')).toBe(true);
    expect(isExplicitLocalOrLanHostname('llm.internal')).toBe(true);
    expect(isExplicitLocalOrLanHostname('nas.home.arpa')).toBe(true);
    expect(isExplicitLocalOrLanHostname('gpu-box.ts.net')).toBe(true);
    expect(isExplicitLocalOrLanHostname('ollama')).toBe(true);
    expect(isExplicitLocalOrLanHostname('metadata.google.internal')).toBe(false);
    expect(isExplicitLocalOrLanHostname('api.openai.com')).toBe(false);

    // ai-provider allows explicit LAN/Tailscale hostnames resolving to RFC1918 / loopback / CGNAT
    await expect(
      resolveAndAssertSafeUrl('https://ollama.local/v1', {
        mode: 'ai-provider',
        lookupHost: async () => [{ address: '192.168.1.50', family: 4 }],
      }),
    ).resolves.toEqual([{ address: '192.168.1.50', family: 4 }]);

    await expect(
      resolveAndAssertSafeUrl('https://gpu-box.ts.net/v1', {
        mode: 'ai-provider',
        lookupHost: async () => [{ address: '100.88.10.20', family: 4 }],
      }),
    ).resolves.toEqual([{ address: '100.88.10.20', family: 4 }]);

    await expect(
      resolveAndAssertSafeUrl('https://vllm/v1', {
        mode: 'ai-provider',
        lookupHost: async () => [{ address: '127.0.0.1', family: 4 }],
      }),
    ).resolves.toEqual([{ address: '127.0.0.1', family: 4 }]);

    // Even .local/.internal domains resolving to cloud metadata / link-local / unspecified MUST be blocked
    for (const forbiddenIp of ['169.254.169.254', 'fe80::1', 'fd00:ec2::254', '0.0.0.0', '::']) {
      await expect(
        resolveAndAssertSafeUrl('https://sneaky.local/v1', {
          mode: 'ai-provider',
          lookupHost: async () => [{ address: forbiddenIp }],
        }),
        `sneaky.local -> ${forbiddenIp}`,
      ).rejects.toThrow();
    }

    await expect(
      resolveAndAssertSafeUrl('https://metadata.google.internal/computeMetadata/v1', {
        mode: 'ai-provider',
        lookupHost: async () => [{ address: '10.0.0.2', family: 4 }],
      }),
    ).rejects.toThrow();

    // Public domain rebinding to private IP stays strictly blocked
    await expect(
      resolveAndAssertSafeUrl('https://evil.example.com/v1', {
        mode: 'ai-provider',
        lookupHost: async () => [{ address: '192.168.1.5', family: 4 }],
      }),
    ).rejects.toThrow();

    // web-search strictly blocks all local/LAN/private hosts
    await expect(
      resolveAndAssertSafeUrl('https://ollama.local/search', {
        mode: 'web-search',
        lookupHost: async () => [{ address: '192.168.1.50', family: 4 }],
      }),
    ).rejects.toThrow();
  });

  it('LLM-25: destroys redirect response stream immediately without draining large bodies', async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(302, { Location: 'https://example.com/next' });
      res.write('redirect-body-should-be-destroyed');
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') {
      server.close();
      throw new Error('Failed to start test HTTP server');
    }

    try {
      const response = await fetchWithPinnedDns(
        `http://redirect.local:${address.port}/test`,
        { method: 'GET' },
        [{ address: '127.0.0.1', family: 4 }],
      );
      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe('https://example.com/next');
      expect(response.body).toBeNull();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('never fires a duplicate fallback request when an error occurs after response headers have already arrived', async () => {
    let requestCount = 0;
    const server = http.createServer((_req, res) => {
      requestCount += 1;
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Length': '1000' });
      res.write('partial');
      setTimeout(() => {
        res.socket?.destroy();
      }, 15);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') {
      server.close();
      throw new Error('Failed to start test HTTP server');
    }

    try {
      const response = await fetchWithPinnedDns(
        `http://midstream-drop.local:${address.port}/post`,
        { method: 'POST', body: '{"hello":"world"}' },
        [
          { address: '127.0.0.1', family: 4 },
          { address: '127.0.0.1', family: 4 },
        ],
      );
      expect(response.status).toBe(200);
      await expect(response.text()).rejects.toThrow();
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(requestCount).toBe(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('R3-AI-03: reader.cancel() on a gzip response stream destroys the upstream HTTP response', async () => {
    let upstreamClosed = false;
    let upstreamFinished = false;
    let activeTimer: ReturnType<typeof setInterval> | null = null;
    let activeRes: http.ServerResponse | null = null;
    let resolveClosed!: () => void;
    const closedPromise = new Promise<void>((resolve) => {
      resolveClosed = resolve;
    });

    const server = http.createServer((_req, res) => {
      activeRes = res;
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Encoding': 'gzip',
      });
      const gzip = zlib.createGzip({ flush: zlib.constants.Z_SYNC_FLUSH });
      gzip.pipe(res);
      res.on('finish', () => {
        upstreamFinished = true;
      });
      res.on('close', () => {
        upstreamClosed = true;
        if (activeTimer) {
          clearInterval(activeTimer);
          activeTimer = null;
        }
        gzip.destroy();
        resolveClosed();
      });
      let count = 0;
      gzip.write('first-gzip-chunk-payload-'.repeat(16));
      activeTimer = setInterval(() => {
        count += 1;
        if (count >= 100 || res.destroyed || res.writableEnded) {
          if (activeTimer) {
            clearInterval(activeTimer);
            activeTimer = null;
          }
          if (!res.destroyed && !res.writableEnded) {
            gzip.end();
          }
          return;
        }
        gzip.write(`chunk-${count}-payload-`.repeat(16));
      }, 20);
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') {
      server.close();
      throw new Error('Failed to start test HTTP server');
    }

    try {
      const response = await fetchWithPinnedDns(
        `http://gzip-cancel.local:${address.port}/stream`,
        { method: 'GET' },
        [{ address: '127.0.0.1', family: 4 }],
      );
      expect(response.status).toBe(200);
      expect(response.headers.get('content-encoding')).toBeNull();
      const reader = response.body?.getReader();
      expect(reader).toBeDefined();
      const first = await reader!.read();
      expect(first.done).toBe(false);
      expect((first.value?.byteLength ?? 0)).toBeGreaterThan(0);

      await reader!.cancel();
      await Promise.race([
        closedPromise,
        new Promise<void>((_resolve, reject) =>
          setTimeout(() => reject(new Error('Upstream gzip response did not close after reader.cancel()')), 1500),
        ),
      ]);
      expect(upstreamClosed).toBe(true);
      expect(upstreamFinished).toBe(false);
    } finally {
      if (activeTimer) {
        clearInterval(activeTimer);
        activeTimer = null;
      }
      activeRes?.socket?.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('R3-AI-03: readBoundedText cancels an oversized gzip response stream without draining it', async () => {
    let upstreamClosed = false;
    let upstreamFinished = false;
    let activeTimer: ReturnType<typeof setInterval> | null = null;
    let activeRes: http.ServerResponse | null = null;
    let resolveClosed!: () => void;
    const closedPromise = new Promise<void>((resolve) => {
      resolveClosed = resolve;
    });

    const server = http.createServer((_req, res) => {
      activeRes = res;
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Encoding': 'gzip',
      });
      const gzip = zlib.createGzip({ flush: zlib.constants.Z_SYNC_FLUSH });
      gzip.pipe(res);
      res.on('finish', () => {
        upstreamFinished = true;
      });
      res.on('close', () => {
        upstreamClosed = true;
        if (activeTimer) {
          clearInterval(activeTimer);
          activeTimer = null;
        }
        gzip.destroy();
        resolveClosed();
      });
      let count = 0;
      gzip.write(Buffer.alloc(1024, 'a'));
      activeTimer = setInterval(() => {
        count += 1;
        if (count >= 100 || res.destroyed || res.writableEnded) {
          if (activeTimer) {
            clearInterval(activeTimer);
            activeTimer = null;
          }
          if (!res.destroyed && !res.writableEnded) {
            gzip.end();
          }
          return;
        }
        gzip.write(Buffer.alloc(1024, 'b'));
      }, 20);
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') {
      server.close();
      throw new Error('Failed to start test HTTP server');
    }

    try {
      const response = await fetchWithPinnedDns(
        `http://gzip-bounded.local:${address.port}/large`,
        { method: 'GET' },
        [{ address: '127.0.0.1', family: 4 }],
      );
      expect(response.status).toBe(200);
      await expect(readBoundedText(response, 512)).rejects.toThrow('过大');

      await Promise.race([
        closedPromise,
        new Promise<void>((_resolve, reject) =>
          setTimeout(() => reject(new Error('Upstream gzip response did not close after readBoundedText limit')), 1500),
        ),
      ]);
      expect(upstreamClosed).toBe(true);
      expect(upstreamFinished).toBe(false);
    } finally {
      if (activeTimer) {
        clearInterval(activeTimer);
        activeTimer = null;
      }
      activeRes?.socket?.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('R3-AI-03: corrupted gzip response rejects cleanly without uncaught errors', async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Encoding': 'gzip',
      });
      res.end(Buffer.from('not-a-valid-gzip-stream'));
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') {
      server.close();
      throw new Error('Failed to start test HTTP server');
    }

    const unexpectedErrors: unknown[] = [];
    const onUncaught = (err: unknown) => {
      unexpectedErrors.push(err);
    };
    const onUnhandled = (reason: unknown) => {
      unexpectedErrors.push(reason);
    };
    process.on('uncaughtException', onUncaught);
    process.on('unhandledRejection', onUnhandled);

    try {
      const response = await fetchWithPinnedDns(
        `http://gzip-corrupt.local:${address.port}/bad`,
        { method: 'GET' },
        [{ address: '127.0.0.1', family: 4 }],
      );
      expect(response.status).toBe(200);
      await expect(response.text()).rejects.toThrow();
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(unexpectedErrors).toEqual([]);
    } finally {
      process.off('uncaughtException', onUncaught);
      process.off('unhandledRejection', onUnhandled);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
