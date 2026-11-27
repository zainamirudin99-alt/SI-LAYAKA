import { NextRequest, NextResponse } from "next/server";

type LegacyVercelHandler = (req: Record<string, unknown>, res: Record<string, unknown>) => Promise<unknown> | unknown;

/**
 * Bridges a Next.js App Router NextRequest to a Node/Vercel (req, res) handler
 * without altering any legacy business logic, headers, status codes, or redirects.
 */
export async function runLegacyApiHandler(
  nextReq: NextRequest,
  handler: LegacyVercelHandler
): Promise<NextResponse> {
  const headersObj: Record<string, string> = {};
  nextReq.headers.forEach((value, key) => {
    headersObj[key.toLowerCase()] = value;
  });

  const queryObj: Record<string, string> = {};
  nextReq.nextUrl.searchParams.forEach((value, key) => {
    queryObj[key] = value;
  });

  let parsedBody: unknown = undefined;
  const method = nextReq.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    const rawText = await nextReq.text();
    if (rawText.length > 0) {
      const contentType = headersObj["content-type"] || "";
      if (contentType.includes("application/json")) {
        try {
          parsedBody = JSON.parse(rawText);
        } catch {
          // Preserve raw invalid string so rpc.js returns its exact parse error payload
          parsedBody = rawText;
        }
      } else {
        parsedBody = rawText;
      }
    } else {
      parsedBody = {};
    }
  }

  let statusCode = 200;
  const resHeaders = new Headers();
  let bodyPayload: BodyInit | null = null;

  const mockReq = {
    method,
    headers: headersObj,
    query: queryObj,
    body: parsedBody,
    url: nextReq.nextUrl.pathname + nextReq.nextUrl.search,
  };

  const mockRes: Record<string, unknown> = {
    status(code: number) {
      statusCode = code;
      return mockRes;
    },
    setHeader(name: string, value: string | string[]) {
      if (Array.isArray(value)) {
        resHeaders.delete(name);
        for (const item of value) resHeaders.append(name, String(item));
      } else {
        resHeaders.set(name, String(value));
      }
      return mockRes;
    },
    getHeader(name: string) {
      return resHeaders.get(name) ?? undefined;
    },
    json(data: unknown) {
      if (!resHeaders.has("content-type")) {
        resHeaders.set("Content-Type", "application/json; charset=utf-8");
      }
      bodyPayload = JSON.stringify(data);
      return mockRes;
    },
    send(data: unknown) {
      if (data === undefined || data === null) {
        bodyPayload = "";
      } else if (typeof data === "string") {
        if (!resHeaders.has("content-type")) {
          const trimmed = data.trimStart();
          const isHtml = trimmed.startsWith("<");
          resHeaders.set(
            "Content-Type",
            isHtml ? "text/html; charset=utf-8" : "text/plain; charset=utf-8"
          );
        }
        bodyPayload = data;
      } else if (Buffer.isBuffer(data) || data instanceof Uint8Array) {
        bodyPayload = new Uint8Array(data);
      } else {
        if (!resHeaders.has("content-type")) {
          resHeaders.set("Content-Type", "application/json; charset=utf-8");
        }
        bodyPayload = JSON.stringify(data);
      }
      return mockRes;
    },
    end(data?: unknown) {
      if (data !== undefined) {
        (mockRes.send as (d: unknown) => unknown)(data);
      } else if (bodyPayload === null) {
        bodyPayload = "";
      }
      return mockRes;
    },
    redirect(statusOrUrl: number | string, maybeUrl?: string) {
      if (typeof statusOrUrl === "number" && typeof maybeUrl === "string") {
        statusCode = statusOrUrl;
        resHeaders.set("Location", maybeUrl);
      } else if (typeof statusOrUrl === "string") {
        statusCode = 302;
        resHeaders.set("Location", statusOrUrl);
      }
      bodyPayload = "";
      return mockRes;
    },
  };

  await handler(mockReq, mockRes);

  return new NextResponse(bodyPayload, {
    status: statusCode,
    headers: resHeaders,
  });
}
