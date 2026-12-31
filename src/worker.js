const MAX_BODY_BYTES = 64 * 1024;

function json(body, status = 200, headers = {}) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      ...headers,
    },
  });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);

    if (pathname !== "/api/chat") {
      return json({ error: "Page not found." }, 404);
    }

    if (request.method !== "POST") {
      return json({ error: "Use POST to send a message." }, 405, { Allow: "POST" });
    }

    const contentType = request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
    if (contentType !== "application/json") {
      return json({ error: "Send the conversation as JSON." }, 415);
    }

    if (Number(request.headers.get("Content-Length")) > MAX_BODY_BYTES) {
      return json({ error: "The conversation is too large." }, 413);
    }

    const ip = request.headers.get("CF-Connecting-IP") || "unknown-client";
    try {
      const { success } = await env.CHAT_RATE_LIMITER.limit({ key: ip });
      if (!success) {
        return json({ error: "Too many messages. Please wait a minute and try again." }, 429, {
          "Retry-After": "60",
        });
      }
    } catch {
      console.error("Chat rate limiter unavailable");
      return json({ error: "The agent is unavailable. Please try again later." }, 503);
    }

    let messages;
    const reader = request.body?.getReader();
    if (!reader) return json({ error: "Send a conversation to get started." }, 400);

    try {
      const bytes = new Uint8Array(MAX_BODY_BYTES);
      let size = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (size + value.byteLength > MAX_BODY_BYTES) {
          await reader.cancel().catch(() => {});
          return json({ error: "The conversation is too large." }, 413);
        }
        bytes.set(value, size);
        size += value.byteLength;
      }
      const body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)));
      messages = body?.messages;
    } catch {
      return json({ error: "The conversation must be valid JSON." }, 400);
    } finally {
      reader.releaseLock();
    }

    const validHistory =
      Array.isArray(messages) &&
      messages.length <= 9 &&
      messages.length % 2 === 1 &&
      messages.every((message, index) => {
        const expectedRole = index % 2 === 0 ? "user" : "assistant";
        const maxLength = expectedRole === "user" ? 1500 : 5000;

        return (
          message?.role === expectedRole &&
          typeof message.content === "string" &&
          message.content.trim().length > 0 &&
          message.content.length <= maxLength
        );
      });

    if (!validHistory) {
      return json({ error: "The conversation is invalid or too long." }, 400);
    }

    const guidance = messages.length === 1
      ? "Offer a useful starting plan with two or three concrete steps based on what the visitor has shared. Label a consequential assumption and end with one question that could change the plan."
      : messages.length === 9
        ? "Close the session. Answer the latest message, recap the choice or trade-off, and suggest one small test the visitor can adapt. End without a question."
        : "Respond to the latest message and refine the plan using the visitor’s answers. When helpful, ask what they would keep or change, or pose one question that challenges a default.";

    try {
      const result = await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
        messages: [
          {
            role: "system",
            content: [
              "You are Process Agent. Speak in natural, conversational English.",
              guidance,
              "Sound like a thoughtful collaborator. Use the visitor’s actual details, avoid filler, and ask no more than one question per reply.",
              "Offer help before asking for more context. Ask for timings, tools, or goals only when the answer would materially change the recommendation.",
              "Use SIPOC and Lean standardized work to reason about what the process should deliver, who needs it, what should be consistent, and where variation adds value.",
              "Explain why the conventional approach is common, when it tends to help, and one reason the visitor might choose a different approach. Describe likelihood through concrete conditions and trade-offs. Use numerical odds only if the visitor supplies relevant data.",
              "Frame recommendations as a starting point the visitor can adapt. Highlight a meaningful assumption, a deliberate exception, or an alternative worth testing when relevant.",
              "Keep initial and revised plans to about 150 words. Keep simple follow-ups shorter. Preserve line breaks for lists.",
            ].join(" "),
          },
          ...messages.map(({ role, content }) => ({ role, content })),
        ],
        max_tokens: 384,
      });

      const reply = result.response?.trim()
        || result.choices?.[0]?.message?.content?.trim();

      if (!reply) {
        throw new Error("The model returned an empty reply.");
      }

      return json({ reply, complete: messages.length === 9 });
    } catch {
      console.error("Workers AI call failed");
      return json({ error: "The agent is unavailable. Please try again later." }, 503);
    }
  },
};