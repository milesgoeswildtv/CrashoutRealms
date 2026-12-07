export function json(data, status = 200, extra = {}) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store", ...extra } });
}

export function redirect(location, ...cookies) {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  for (const value of cookies) headers.append("Set-Cookie", value);
  return new Response(null, { status: 302, headers });
}

export function readCookie(request, name) {
  const prefix = name + "=";
  return request.headers.get("Cookie")?.split(/;\s*/).find(part => part.startsWith(prefix))?.slice(prefix.length);
}

export function cookie(name, value, age) {
  return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}`;
}

export function sameOrigin(request) {
  return request.headers.get("Origin") === new URL(request.url).origin;
}

export async function readJson(request, limit = 8192) {
  if (!request.headers.get("Content-Type")?.match(/^application\/json\b/i) || !request.body) {
    return { response: json({ error: "Expected a JSON request." }, 415) };
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        return { response: json({ error: "Request is too large." }, 413) };
      }
      text += decoder.decode(value, { stream: true });
    }
    return { data: JSON.parse(text + decoder.decode()) };
  } catch {
    return { response: json({ error: "Invalid JSON." }, 400) };
  } finally {
    reader.releaseLock();
  }
}
