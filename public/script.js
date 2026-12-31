const chatForm = document.querySelector("#chat-form");
const conversation = document.querySelector("#conversation");
const messageField = document.querySelector("#message");
const sendButton = chatForm.querySelector("button");
const examples = document.querySelector("#examples");
const progress = document.querySelector("#session-progress");
const dialog = document.querySelector("#session-dialog");
const copyStatus = document.querySelector("#copy-status");
const reviewButton = document.querySelector("#review-session");
const copyButton = document.querySelector("#copy-plan");
const messages = [];
let complete = false;

function addMessage(speaker, text) {
  const bubble = document.createElement("p");
  bubble.className = "message " + speaker.toLowerCase();
  const label = document.createElement("strong");
  label.textContent = speaker;
  bubble.append(label, document.createTextNode(text));
  conversation.append(bubble);
  conversation.scrollTop = conversation.scrollHeight;
}

function startSession() {
  messages.length = 0;
  complete = false;
  chatForm.reset();
  chatForm.hidden = false;
  sendButton.disabled = false;
  messageField.readOnly = false;
  sendButton.firstChild.textContent = "Send ";
  examples.hidden = false;
  reviewButton.hidden = true;
  progress.textContent = "0 / 5 messages";
  conversation.replaceChildren();
  addMessage("Agent", "What’s a task you keep doing the same way? Tell me a little about it and we’ll find a starting point.");
}

function showSummary() {
  copyStatus.textContent = "";
  dialog.showModal();
}

examples.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button || sendButton.disabled) return;
  messageField.value = button.textContent.trim();
  messageField.focus();
});

reviewButton.addEventListener("click", showSummary);
document.querySelector("#new-session").addEventListener("click", () => {
  dialog.close();
  startSession();
  messageField.focus();
});

copyButton.addEventListener("click", async () => {
  const notes = messages.filter(({ role }) => role === "assistant")
    .map(({ content }) => content).join("\n\n");
  try {
    await navigator.clipboard.writeText(notes);
    copyStatus.textContent = "Plan copied!";
  } catch {
    copyStatus.textContent = "Copy unavailable. Close this summary to select the plan in the chat.";
  }
});

messageField.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;

  event.preventDefault();
  if (!event.repeat && !sendButton.disabled && messageField.value.trim()) {
    chatForm.requestSubmit();
  }
});

chatForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const content = messageField.value.trim();
  if (!content || sendButton.disabled || complete) return;

  const nextMessages = [...messages, { role: "user", content }];
  sendButton.disabled = true;
  messageField.readOnly = true;
  sendButton.firstChild.textContent = "Thinking… ";

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: nextMessages }),
    });
    const data = await response.json();
    if (!response.ok || !data.reply) {
      throw new Error(data.error || "The agent is unavailable. Please try again later.");
    }

    messages.push({ role: "user", content }, { role: "assistant", content: data.reply });
    addMessage("You", content);
    addMessage("Agent", data.reply);
    chatForm.reset();
    examples.hidden = true;
    progress.textContent = (messages.length / 2) + " / 5 messages";
    complete = data.complete === true;
    if (complete) {
      chatForm.hidden = true;
      reviewButton.hidden = false;
      reviewButton.focus();
      showSummary();
    }
  } catch (error) {
    addMessage("Status", error.message || "Please try again later.");
  } finally {
    sendButton.disabled = complete;
    messageField.readOnly = complete;
    sendButton.firstChild.textContent = "Send ";
    if (!complete) messageField.focus();
  }
});

startSession();
