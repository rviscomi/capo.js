import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker/worker.js";

test("Worker - OPTIONS preflight", async (t) => {
  await t.test("allows matching origin", async () => {
    const request = new Request("http://localhost/auth", {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:3000",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    const response = await worker.fetch(request, {});
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), "http://localhost:3000");
    assert.equal(response.headers.get("Access-Control-Allow-Headers"), "content-type");
  });

  await t.test("handles non-allowed origin", async () => {
    const request = new Request("http://localhost/auth", {
      method: "OPTIONS",
      headers: {
        Origin: "http://disallowed-origin.com",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    const response = await worker.fetch(request, {});
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
    assert.ok(response.headers.get("Vary")?.includes("Origin"));
  });

  await t.test("allows preflight without Access-Control-Request-Headers", async () => {
    const request = new Request("http://localhost/api?url=https%3A%2F%2Fexample.com", {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:3000",
        "Access-Control-Request-Method": "GET",
      },
    });
    const response = await worker.fetch(request, {});
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), "http://localhost:3000");
    assert.ok(response.headers.get("Vary")?.includes("Origin"));
  });

  await t.test("handles simple OPTIONS request", async () => {
    const request = new Request("http://localhost/auth", {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:3000",
      },
    });
    const response = await worker.fetch(request, {});
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Allow"), "GET,POST,OPTIONS");
  });
});

test("Worker - /auth endpoint", async (t) => {
  await t.test("returns 405 for non-POST method", async () => {
    const request = new Request("http://localhost/auth", {
      method: "GET",
      headers: { Origin: "http://localhost:3000" },
    });
    const response = await worker.fetch(request, {});
    assert.equal(response.status, 405);
    const body = await response.json();
    assert.deepEqual(body, { error: "Method Not Allowed" });
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), "http://localhost:3000");
  });

  await t.test("returns 400 for missing code", async () => {
    const request = new Request("http://localhost/auth", {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ redirect_uri: "http://localhost:3000/callback" }),
    });
    const response = await worker.fetch(request, {});
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.deepEqual(body, { error: "Missing code" });
  });

  await t.test("exchanges code for token using env DEV client ID", async () => {
    const originalFetch = globalThis.fetch;
    /** @type {string | URL | Request | undefined} */
    let fetchedUrl;
    /** @type {RequestInit | undefined} */
    let fetchedOptions;
    globalThis.fetch = async (url, options) => {
      fetchedUrl = url;
      fetchedOptions = options;
      return new Response(JSON.stringify({ access_token: "dev_secret_token", token_type: "bearer" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    try {
      const env = {
        DEV_GITHUB_CLIENT_ID: "dev_client_123",
        DEV_GITHUB_CLIENT_SECRET: "dev_secret_456",
      };
      const request = new Request("http://localhost/auth", {
        method: "POST",
        headers: {
          Origin: "http://localhost:3000",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          code: "test_code",
          redirect_uri: "http://localhost:3000/callback",
          client_id: "dev_client_123",
        }),
      });

      const response = await worker.fetch(request, env);
      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.access_token, "dev_secret_token");
      assert.equal(fetchedUrl, "https://github.com/login/oauth/access_token");
      assert.ok(fetchedOptions && typeof fetchedOptions.body === "string");
      assert.deepEqual(JSON.parse(fetchedOptions.body), {
        client_id: "dev_client_123",
        client_secret: "dev_secret_456",
        code: "test_code",
        redirect_uri: "http://localhost:3000/callback",
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test("exchanges code for token using env PROD client ID", async () => {
    const originalFetch = globalThis.fetch;
    /** @type {RequestInit | undefined} */
    let fetchedOptions;
    globalThis.fetch = async (url, options) => {
      fetchedOptions = options;
      return new Response(JSON.stringify({ access_token: "prod_secret_token" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    try {
      const env = {
        PROD_GITHUB_CLIENT_ID: "prod_client_123",
        PROD_GITHUB_CLIENT_SECRET: "prod_secret_456",
      };
      const request = new Request("http://localhost/auth", {
        method: "POST",
        headers: {
          Origin: "https://rviscomi.github.io",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          code: "test_code",
          redirect_uri: "https://rviscomi.github.io/capo.js/",
          client_id: "prod_client_123",
        }),
      });

      const response = await worker.fetch(request, env);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Access-Control-Allow-Origin"), "https://rviscomi.github.io");
      assert.ok(fetchedOptions && typeof fetchedOptions.body === "string");
      assert.deepEqual(JSON.parse(fetchedOptions.body), {
        client_id: "prod_client_123",
        client_secret: "prod_secret_456",
        code: "test_code",
        redirect_uri: "https://rviscomi.github.io/capo.js/",
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test("rejects unknown client_id", async () => {
    const env = {
      DEV_GITHUB_CLIENT_ID: "dev_client_123",
      DEV_GITHUB_CLIENT_SECRET: "dev_secret_456",
    };
    const request = new Request("http://localhost/auth", {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ code: "test_code", client_id: "attacker_client" }),
    });
    const response = await worker.fetch(request, env);
    assert.equal(response.status, 400);
    const data = await response.json();
    assert.deepEqual(data, { error: "Invalid client_id" });
  });

  await t.test("rejects disallowed or cross-origin redirect_uri", async () => {
    const env = {
      DEV_GITHUB_CLIENT_ID: "dev_client_123",
      DEV_GITHUB_CLIENT_SECRET: "dev_secret_456",
    };
    for (const badRedirect of ["https://evil.example/callback", "https://rviscomi.github.io/capo.js/"]) {
      const request = new Request("http://localhost/auth", {
        method: "POST",
        headers: {
          Origin: "http://localhost:3000",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          code: "test_code",
          client_id: "dev_client_123",
          redirect_uri: badRedirect,
        }),
      });
      const response = await worker.fetch(request, env);
      assert.equal(response.status, 400, `Expected 400 for redirect_uri ${badRedirect}`);
      const data = await response.json();
      assert.deepEqual(data, { error: "Invalid redirect_uri" });
    }
  });

  await t.test("rejects /auth from non-app origins like dash.cloudflare.com", async () => {
    const request = new Request("http://localhost/auth", {
      method: "POST",
      headers: {
        Origin: "https://dash.cloudflare.com",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ code: "test_code", client_id: "dev_client_123" }),
    });
    const response = await worker.fetch(request, {
      DEV_GITHUB_CLIENT_ID: "dev_client_123",
      DEV_GITHUB_CLIENT_SECRET: "dev_secret_456",
    });
    assert.equal(response.status, 403);
  });

  await t.test("returns 400 for malformed JSON body", async () => {
    const request = new Request("http://localhost/auth", {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        "Content-Type": "application/json",
      },
      body: "{not-json",
    });
    const response = await worker.fetch(request, {});
    assert.equal(response.status, 400);
    const data = await response.json();
    assert.deepEqual(data, { error: "Invalid JSON body" });
  });

  await t.test("handles upstream fetch error gracefully without leaking internals", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error("Sensitive upstream details");
    };

    try {
      const env = {
        DEV_GITHUB_CLIENT_ID: "dev_client_123",
        DEV_GITHUB_CLIENT_SECRET: "dev_secret_456",
      };
      const request = new Request("http://localhost/auth", {
        method: "POST",
        headers: {
          Origin: "http://localhost:3000",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ code: "test_code", client_id: "dev_client_123" }),
      });
      const response = await worker.fetch(request, env);
      assert.equal(response.status, 500);
      const data = await response.json();
      assert.equal(data.error, "Internal Server Error");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test("Worker - proxy endpoint (/api?url=...)", async (t) => {
  await t.test("returns 400 when url parameter is missing", async () => {
    const request = new Request("http://localhost/api", {
      headers: { Origin: "http://localhost:3000" },
    });
    const response = await worker.fetch(request, {});
    assert.equal(response.status, 400);
    const text = await response.text();
    assert.equal(text, "Missing `url` parameter");
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), "http://localhost:3000");
  });

  await t.test("rejects missing or disallowed origin with 403", async () => {
    let fetchCalled = false;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      fetchCalled = true;
      return new Response("ok");
    };

    try {
      const reqNoOrigin = new Request("http://localhost/api?url=https%3A%2F%2Fexample.com");
      const resNoOrigin = await worker.fetch(reqNoOrigin, {});
      assert.equal(resNoOrigin.status, 403);
      assert.equal(fetchCalled, false);

      const reqBadOrigin = new Request("http://localhost/api?url=https%3A%2F%2Fexample.com", {
        headers: { Origin: "https://evil.example" },
      });
      const resBadOrigin = await worker.fetch(reqBadOrigin, {});
      assert.equal(resBadOrigin.status, 403);
      assert.equal(fetchCalled, false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test("blocks private/loopback/non-http SSRF targets", async () => {
    const blocked = [
      "http://127.0.0.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.1/",
      "http://198.18.0.1/",
      "http://192.0.0.1/",
      "http://[::1]/",
      "http://[::127.0.0.1]/",
      "http://[0:1::1]/",
      "http://[100::1]/",
      "http://[64:ff9b::169.254.169.254]/",
      "http://[2001::1]/",
      "http://[2001:2::1]/",
      "http://[2001:db8::1]/",
      "http://[2002:7f00:1::]/",
      "http://[2002:a9fe:a9fe::]/",
      "http://[ff02::1]/",
      "http://[fec0::1]/",
      "http://localhost:8080/",
      "http://localhost./",
      "http://metadata.google.internal./",
      "file:///etc/passwd",
      "https://user:pass@example.com/",
    ];
    for (const target of blocked) {
      const request = new Request(`http://localhost/api?url=${encodeURIComponent(target)}`, {
        headers: { Origin: "http://localhost:3000" },
      });
      const response = await worker.fetch(request, {});
      assert.equal(response.status, 400, `Expected 400 for ${target}`);
    }
  });

  await t.test("rejects non-string redirect_uri on /auth", async () => {
    const env = {
      DEV_GITHUB_CLIENT_ID: "dev_client_123",
      DEV_GITHUB_CLIENT_SECRET: "dev_secret_456",
    };
    const request = new Request("http://localhost/auth", {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        code: "test_code",
        client_id: "dev_client_123",
        redirect_uri: ["http://localhost:3000"],
      }),
    });
    const response = await worker.fetch(request, env);
    assert.equal(response.status, 400);
  });

  await t.test("returns 502 when exceeding MAX_REDIRECTS", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      return new Response(null, {
        status: 302,
        headers: { Location: "https://example.com/loop" },
      });
    };

    try {
      const request = new Request("http://localhost/api?url=https%3A%2F%2Fexample.com", {
        headers: { Origin: "http://localhost:3000" },
      });
      const response = await worker.fetch(request, {});
      assert.equal(response.status, 502);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test("rejects streaming bodies exceeding 2 MB without Content-Length", async () => {
    const originalFetch = globalThis.fetch;
    const chunk = new Uint8Array(1024 * 1024); // 1 MB
    let sent = 0;
    const stream = new ReadableStream({
      pull(controller) {
        if (sent < 3) {
          controller.enqueue(chunk);
          sent++;
        } else {
          controller.close();
        }
      },
    });
    globalThis.fetch = async () => {
      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });
    };

    try {
      const request = new Request("http://localhost/api?url=https%3A%2F%2Fexample.com", {
        headers: { Origin: "http://localhost:3000" },
      });
      const response = await worker.fetch(request, {});
      assert.equal(response.status, 413);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test("returns 502 with CORS headers on mid-stream body read error", async () => {
    const originalFetch = globalThis.fetch;
    const stream = new ReadableStream({
      pull(controller) {
        controller.error(new Error("Stream timeout"));
      },
    });
    globalThis.fetch = async () => {
      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });
    };

    try {
      const request = new Request("http://localhost/api?url=https%3A%2F%2Fexample.com", {
        headers: { Origin: "http://localhost:3000" },
      });
      const response = await worker.fetch(request, {});
      assert.equal(response.status, 502);
      assert.equal(response.headers.get("Access-Control-Allow-Origin"), "http://localhost:3000");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test("blocks redirects to disallowed targets", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      return new Response(null, {
        status: 302,
        headers: { Location: "http://169.254.169.254/latest/meta-data/" },
      });
    };

    try {
      const request = new Request("http://localhost/api?url=https%3A%2F%2Fexample.com", {
        headers: { Origin: "http://localhost:3000" },
      });
      const response = await worker.fetch(request, {});
      assert.equal(response.status, 400);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test("allows public global unicast IPv6 targets", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      return new Response("<html><head></head></html>", {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    };

    try {
      const request = new Request(`http://localhost/api?url=${encodeURIComponent("https://[2606:4700:4700::1111]/")}`, {
        headers: { Origin: "http://localhost:3000" },
      });
      const response = await worker.fetch(request, {});
      assert.equal(response.status, 200);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test("shares a single AbortSignal across redirect hops", async () => {
    const originalFetch = globalThis.fetch;
    /** @type {AbortSignal[]} */
    const seenSignals = [];
    let calls = 0;
    globalThis.fetch = async (_targetUrl, init) => {
      calls++;
      if (init?.signal) seenSignals.push(init.signal);
      if (calls === 1) {
        return new Response(null, {
          status: 302,
          headers: { Location: "https://example.com/next" },
        });
      }
      return new Response("<html></html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });
    };

    try {
      const request = new Request("http://localhost/api?url=https%3A%2F%2Fexample.com", {
        headers: { Origin: "http://localhost:3000" },
      });
      const response = await worker.fetch(request, {});
      assert.equal(response.status, 200);
      assert.equal(seenSignals.length, 2);
      assert.equal(seenSignals[0], seenSignals[1]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test("rejects non-HTML or missing content types with 415", async () => {
    const originalFetch = globalThis.fetch;
    for (const contentType of ["application/octet-stream", "text/html.evil", null]) {
      globalThis.fetch = async () => {
        const headers = new Headers();
        if (contentType !== null) {
          headers.set("Content-Type", contentType);
        }
        return new Response("payload", { status: 200, headers });
      };

      try {
        const request = new Request("http://localhost/api?url=https%3A%2F%2Fexample.com", {
          headers: { Origin: "http://localhost:3000" },
        });
        const response = await worker.fetch(request, {});
        assert.equal(response.status, 415, `Expected 415 for Content-Type: ${contentType}`);
      } finally {
        globalThis.fetch = originalFetch;
      }
    }
  });

  await t.test("rejects oversized responses with 413 when </head> is not found within limit", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      return new Response("<html></html>", {
        status: 200,
        headers: {
          "Content-Type": "text/html",
          "Content-Length": String(5 * 1024 * 1024),
        },
      });
    };

    try {
      const request = new Request("http://localhost/api?url=https%3A%2F%2Fexample.com", {
        headers: { Origin: "http://localhost:3000" },
      });
      const response = await worker.fetch(request, {});
      assert.equal(response.status, 413);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test("truncates oversized HTML responses cleanly after </head> and cancels remaining stream", async () => {
    const originalFetch = globalThis.fetch;
    const headChunk = new TextEncoder().encode(
      '<!DOCTYPE html><html><head><meta charset="utf-8"><script>const s = "</head>";</script><title>Huge Spec</title></head><body><main>',
    );
    const bodyChunk = new Uint8Array(1024 * 1024).fill(65); // 1 MB 'A'
    let chunksPulled = 0;
    let cancelled = false;

    // 1. With Content-Length > 2 MB: cancels immediately after first chunk containing </head>
    globalThis.fetch = async () => {
      chunksPulled = 0;
      cancelled = false;
      const stream = new ReadableStream({
        pull(controller) {
          chunksPulled++;
          if (chunksPulled === 1) {
            controller.enqueue(headChunk);
          } else if (chunksPulled <= 5) {
            controller.enqueue(bodyChunk);
          } else {
            controller.close();
          }
        },
        cancel() {
          cancelled = true;
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Length": String(16 * 1024 * 1024),
        },
      });
    };

    try {
      const request = new Request("http://localhost/api?url=https%3A%2F%2Fhtml.spec.whatwg.org%2F", {
        headers: { Origin: "http://localhost:3000" },
      });
      const response = await worker.fetch(request, {});
      assert.equal(response.status, 200);
      const text = await response.text();
      assert.equal(
        text,
        '<!DOCTYPE html><html><head><meta charset="utf-8"><script>const s = "</head>";</script><title>Huge Spec</title></head><body></body></html>',
      );
      assert.equal(cancelled, true);
      assert.ok(chunksPulled < 5, "Should cancel stream before pulling remaining body chunks");

      // 2. Chunked stream without Content-Length exceeding 2 MB after </head>
      globalThis.fetch = async () => {
        let step = 0;
        const stream = new ReadableStream({
          pull(controller) {
            step++;
            if (step === 1) {
              controller.enqueue(headChunk);
            } else if (step <= 4) {
              controller.enqueue(bodyChunk);
            } else {
              controller.close();
            }
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { "Content-Type": "text/html" },
        });
      };

      const chunkedRes = await worker.fetch(request, {});
      assert.equal(chunkedRes.status, 200);
      const chunkedText = await chunkedRes.text();
      assert.ok(chunkedText.includes("<title>Huge Spec</title></head><body></body></html>"));

      // 3. 1-byte-per-chunk incremental streaming across comments (`-->`, `--!>`), unquoted apostrophes, <template>, and <script>
      const trickyPrefix =
        "<!DOCTYPE html><html><!-- </head> --!><head><meta name=desc content=it's><template></head></template><script>const h = '</head>';</script></head>";
      const trickyBytes = new TextEncoder().encode(`${trickyPrefix}<body><p>That's body</p>`);
      globalThis.fetch = async () => {
        let idx = 0;
        const stream = new ReadableStream({
          pull(controller) {
            if (idx < trickyBytes.length) {
              controller.enqueue(trickyBytes.subarray(idx, idx + 1));
              idx++;
            } else {
              controller.enqueue(bodyChunk);
            }
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Length": String(16 * 1024 * 1024),
          },
        });
      };

      const byteStreamRes = await worker.fetch(request, {});
      assert.equal(byteStreamRes.status, 200);
      assert.equal(await byteStreamRes.text(), `${trickyPrefix}<body></body></html>`);

      // 4. Linear-time performance guard: 2 MB unclosed attribute stream in 4 KB chunks must not rescan quadratically
      const bigAttrBytes = new TextEncoder().encode(`<head><meta ${"a ".repeat(1024 * 1024 - 16)}></head>`);
      globalThis.fetch = async () => {
        let off = 0;
        const stream = new ReadableStream({
          pull(controller) {
            if (off < bigAttrBytes.length) {
              controller.enqueue(bigAttrBytes.subarray(off, off + 4096));
              off += 4096;
            } else {
              controller.close();
            }
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            "Content-Type": "text/html",
            "Content-Length": String(8 * 1024 * 1024),
          },
        });
      };
      const t0 = performance.now();
      const bigAttrRes = await worker.fetch(request, {});
      const elapsedMs = performance.now() - t0;
      assert.equal(bigAttrRes.status, 200);
      assert.ok(elapsedMs < 500, `Expected linear-time scan (<500ms), took ${elapsedMs.toFixed(1)}ms`);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test("proxies successful target response", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (targetUrl) => {
      assert.equal(targetUrl, "https://example.com/");
      return new Response("<html><head></head></html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });
    };

    try {
      const request = new Request("http://localhost/api?url=https%3A%2F%2Fexample.com", {
        headers: { Origin: "http://localhost:3000" },
      });
      const response = await worker.fetch(request, {});
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Content-Type"), "text/plain;charset=utf-8");
      assert.equal(response.headers.get("Access-Control-Allow-Origin"), "http://localhost:3000");
      const text = await response.text();
      assert.equal(text, "<html><head></head></html>");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test("returns 502 on fetch failure", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error("Connection refused");
    };

    try {
      const request = new Request("http://localhost/api?url=https%3A%2F%2Fexample.com", {
        headers: { Origin: "http://localhost:3000" },
      });
      const response = await worker.fetch(request, {});
      assert.equal(response.status, 502);
      const text = await response.text();
      assert.equal(text, "Fetch error");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test("returns 404 when target returns 530 status", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      return new Response("", { status: 530 });
    };

    try {
      const request = new Request("http://localhost/api?url=https%3A%2F%2Fexample.com", {
        headers: { Origin: "http://localhost:3000" },
      });
      const response = await worker.fetch(request, {});
      assert.equal(response.status, 404);
      const text = await response.text();
      assert.equal(text, "Page does not exist");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test("returns 502 when target returns non-ok status", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      return new Response("Internal Server Error", { status: 500 });
    };

    try {
      const request = new Request("http://localhost/api?url=https%3A%2F%2Fexample.com", {
        headers: { Origin: "http://localhost:3000" },
      });
      const response = await worker.fetch(request, {});
      assert.equal(response.status, 502);
      const text = await response.text();
      assert.equal(text, "Bad response from target");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test(
    "returns JSON envelope with html, headers (excluding Set-Cookie), and final url when format=json",
    async () => {
      const originalFetch = globalThis.fetch;
      /** @type {string | null} */
      let capturedAccept = null;
      let callCount = 0;
      globalThis.fetch = async (input, init) => {
        callCount++;
        capturedAccept = new Headers(init?.headers).get("accept");
        if (callCount === 1) {
          return new Response(null, {
            status: 301,
            headers: { Location: "https://www.example.com/landing" },
          });
        }
        const headers = new Headers();
        headers.set("Content-Type", "text/html; charset=utf-8");
        headers.set("Link", "</app.js>; rel=preload; as=script");
        headers.append("Set-Cookie", "session=secret; HttpOnly");
        headers.append("Set-Cookie2", "legacy=secret");
        return new Response("<html><head><title>Hi</title></head></html>", {
          status: 200,
          headers,
        });
      };

      try {
        const request = new Request("http://localhost/api?url=https%3A%2F%2Fexample.com&format=json", {
          headers: { Origin: "http://localhost:3000" },
        });
        const response = await worker.fetch(request, {});
        assert.equal(response.status, 200);
        assert.ok(response.headers.get("Content-Type")?.includes("application/json"));
        assert.ok(String(capturedAccept).includes("text/html"));

        const payload = await response.json();
        assert.equal(payload.html, "<html><head><title>Hi</title></head></html>");
        assert.equal(payload.url, "https://www.example.com/landing");
        assert.ok(Array.isArray(payload.headers));
        const names = payload.headers.map((/** @type {[string, string]} */ [k]) => k.toLowerCase());
        assert.ok(names.includes("link"));
        assert.ok(!names.includes("set-cookie"));
        assert.ok(!names.includes("set-cookie2"));
      } finally {
        globalThis.fetch = originalFetch;
      }
    },
  );

  await t.test("preserves non-2xx error responses even when format=json is requested", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      return new Response('{"not":"html"}', {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    try {
      const request = new Request("http://localhost/api?url=https%3A%2F%2Fexample.com&format=json", {
        headers: { Origin: "http://localhost:3000" },
      });
      const response = await worker.fetch(request, {});
      assert.equal(response.status, 415);
      assert.equal(await response.text(), "Target did not return HTML");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test("supports /api endpoint with same-origin Sec-Fetch-Site and capo.rviscomi.dev origin", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      return new Response("<html><head></head></html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });
    };

    try {
      const sameOriginReq = new Request("https://capo.rviscomi.dev/api?url=https%3A%2F%2Fexample.com&format=json", {
        headers: { "Sec-Fetch-Site": "same-origin" },
      });
      const sameOriginRes = await worker.fetch(sameOriginReq, {});
      assert.equal(sameOriginRes.status, 200);
      assert.equal(sameOriginRes.headers.get("Content-Type"), "application/json;charset=utf-8");

      const unknownRes = await worker.fetch(
        new Request("https://capo.rviscomi.dev/api/unknown", {
          headers: { Origin: "https://capo.rviscomi.dev" },
        }),
        {},
      );
      assert.equal(unknownRes.status, 404);

      const retiredRootRes = await worker.fetch(
        new Request("https://capo.rviscomi.dev/?url=https%3A%2F%2Fexample.com", {
          headers: { Origin: "https://capo.rviscomi.dev" },
        }),
        {},
      );
      assert.equal(retiredRootRes.status, 404);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test(
    "allows local dev origins on any port (wrangler dev / custom worktree ports) and rejects spoofed hosts",
    async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async () => {
        return new Response("<html><head></head></html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        });
      };

      try {
        for (const devOrigin of ["http://localhost:8787", "http://127.0.0.1:8787", "http://localhost:4325"]) {
          const sameOriginRes = await worker.fetch(
            new Request(`${devOrigin}/api?url=https%3A%2F%2Fexample.com&format=json`, {
              headers: { "Sec-Fetch-Site": "same-origin" },
            }),
            {},
          );
          assert.equal(sameOriginRes.status, 200, `Expected 200 for same-origin ${devOrigin}`);

          const corsRes = await worker.fetch(
            new Request("https://capo.rviscomi.dev/api?url=https%3A%2F%2Fexample.com", {
              headers: { Origin: devOrigin },
            }),
            {},
          );
          assert.equal(corsRes.status, 200, `Expected 200 for CORS Origin ${devOrigin}`);
          assert.equal(corsRes.headers.get("Access-Control-Allow-Origin"), devOrigin);
        }

        for (const spoofedOrigin of ["http://localhost.evil.example", "https://localhost:8787", "null"]) {
          const res = await worker.fetch(
            new Request("https://capo.rviscomi.dev/api?url=https%3A%2F%2Fexample.com", {
              headers: { Origin: spoofedOrigin },
            }),
            {},
          );
          assert.equal(res.status, 403, `Expected 403 for spoofed origin ${spoofedOrigin}`);
        }
      } finally {
        globalThis.fetch = originalFetch;
      }
    },
  );

  await t.test("supports /api/auth endpoint for capo.rviscomi.dev origin", async () => {
    const request = new Request("https://capo.rviscomi.dev/api/auth", {
      method: "POST",
      headers: {
        Origin: "https://capo.rviscomi.dev",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ redirect_uri: "https://capo.rviscomi.dev/user/demo/" }),
    });
    const response = await worker.fetch(request, {});
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.deepEqual(body, { error: "Missing code" });
  });
});
