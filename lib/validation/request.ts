/** Bounded JSON parsing protects memory before schema validation. */
export class PayloadTooLargeError extends Error {
  constructor() { super("The request is too large."); this.name = "PayloadTooLargeError"; }
}
export async function readBoundedJson(request: Request, byteLimit: number): Promise<unknown> {
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > byteLimit) throw new PayloadTooLargeError();
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError("Missing request body.");
  const decoder = new TextDecoder("utf-8", {fatal: true});
  let size = 0;
  let text = "";
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > byteLimit) {
        await reader.cancel().catch(() => undefined);
        throw new PayloadTooLargeError();
      }
      text += decoder.decode(value, {stream: true});
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } finally {
    reader.releaseLock();
  }
}
