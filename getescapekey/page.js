// Sends an escape key request (email, request code and reason) to the Curbox developer's
// Discord channel. Curbox and Commitment Lock read codes the same way as normalize() here:
// see EscapeKey.kt in the app, and change both together.

// Kept in pieces so a search of the source for webhook links doesn't turn it up whole.
// It is not a secret: anyone who opens this page can read it.
const WEBHOOK = [
  "https://discord.com/api/webhooks",
  "1588597171026923754",
  "dmLa5z9f9pFPqYbQCamjArjZ6ztd_Vwk9xSBdY8bTflWF95WzuGsX7sIEAf_eBTN67xf",
].join("/");

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_LENGTH = 10;
const MIN_DETAILS = 40;
const MAX_DETAILS = 1000;
const SENT_STORE = "curbox-escape-requests";
const RESEND_AFTER_MS = 24 * 60 * 60 * 1000;

const REASONS = {
  urgent: { label: "I need a blocked app right now", question: "What do you need, and why now?" },
  mistake: { label: "I set it up wrong", question: "What went wrong?" },
  password: { label: "I forgot my password", question: "How did you lose it?" },
  broken: { label: "Something is not working", question: "What is not working?" },
  stop: { label: "I want to stop using Curbox", question: "Why do you want to stop?" },
  other: { label: "Something else", question: "Tell us what happened" },
};

const $ = (id) => document.getElementById(id);
const form = $("keyForm");
const email = $("email");
const code = $("code");
const details = $("details");
const agree = $("agree");
const send = $("send");

/** Upper case without spaces or dashes, reading O as 0 and I or L as 1, as the app does. */
const normalize = (text) =>
  text.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
const isCode = (value) => value.length === CODE_LENGTH && [...value].every((c) => ALPHABET.includes(c));
const shown = (value) => `${value.slice(0, 5)}-${value.slice(5)}`;

function showError(input, box, message) {
  box.textContent = message;
  box.hidden = !message;
  if (input) input.setAttribute("aria-invalid", message ? "true" : "false");
}

const chosenReason = () => form.querySelector('input[name="reason"]:checked')?.value;
const detailsLength = () => details.value.trim().length;

// ---------------------------------------------------------------- Checks

function checkEmail() {
  const value = email.value.trim();
  const message = !value
    ? "Add the email we should answer."
    : !email.checkValidity()
      ? "That email doesn't look right. Check it for typos."
      : "";
  showError(email, $("emailError"), message);
  return !message;
}

function checkCode() {
  const value = normalize(code.value);
  let message = "";
  if (!value) message = "Paste the code from the escape key screen.";
  else if (!isCode(value)) {
    message = `That isn't an escape key code. It has ${CODE_LENGTH} letters and numbers, like 7K3QD-M9XTA. Copy it from the app and paste it here.`;
  }
  showError(code, $("codeError"), message);
  return !message;
}

function checkReason() {
  const message = chosenReason() ? "" : "Pick the reason closest to yours.";
  showError(null, $("reasonError"), message);
  return !message;
}

function checkDetails() {
  const length = detailsLength();
  const message = !length
    ? "Tell us what happened. Without a reason, you won't be given a key."
    : length < MIN_DETAILS
      ? "Say a bit more: what happened, and why your wait or password can't get you out."
      : "";
  showError(details, $("detailsError"), message);
  return !message;
}

function checkAgree() {
  const message = agree.checked ? "" : "Tick this to show you've read it.";
  showError(null, $("agreeError"), message);
  return !message;
}

function updateCount() {
  const length = detailsLength();
  const count = $("detailsCount");
  count.textContent = length < MIN_DETAILS ? `${length} / ${MIN_DETAILS} min` : `${length} / ${MAX_DETAILS}`;
  count.classList.toggle("count--ok", length >= MIN_DETAILS);
}

// ---------------------------------------------------------------- Sending twice

function readSent() {
  try {
    return JSON.parse(localStorage.getItem(SENT_STORE) ?? "{}");
  } catch {
    return {};
  }
}

function rememberSent(key) {
  const sent = readSent();
  const now = Date.now();
  for (const [k, at] of Object.entries(sent)) if (now - at > RESEND_AFTER_MS) delete sent[k];
  sent[key] = now;
  try {
    localStorage.setItem(SENT_STORE, JSON.stringify(sent));
  } catch {
    // Some private tabs can't save. Sending twice is then possible, which is fine.
  }
}

const sentRecently = (key) => Date.now() - (readSent()[key] ?? 0) < RESEND_AFTER_MS;

// ---------------------------------------------------------------- Send

/** Discord renders Markdown; inline code keeps an address like a_b_c@x.com readable. */
const asCode = (text) => `\`${text.replace(/`/g, "'")}\``;

function payload(emailValue, codeValue, reason, text) {
  return {
    username: "Escape key requests",
    // People can type @everyone. Nothing in a request should ping anyone.
    allowed_mentions: { parse: [] },
    embeds: [
      {
        title: `Escape key request ${shown(codeValue)}`,
        color: 0x86d7c4,
        fields: [
          { name: "Code", value: asCode(shown(codeValue)), inline: true },
          { name: "Email", value: asCode(emailValue), inline: true },
          { name: "Reason", value: REASONS[reason].label },
          { name: REASONS[reason].question, value: text.slice(0, MAX_DETAILS) },
        ],
        footer: { text: "curbox.app/getescapekey" },
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

function showSent(emailValue) {
  form.hidden = true;
  $("sentEmail").textContent = emailValue;
  $("sent").hidden = false;
  $("sentTitle").focus();
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  showError(null, $("formError"), "");

  // Every check runs, so every problem shows at once; focus goes to the first.
  const failed = [
    [checkEmail(), email],
    [checkCode(), code],
    [checkReason(), form.querySelector('input[name="reason"]')],
    [checkDetails(), details],
    [checkAgree(), agree],
  ].find(([ok]) => !ok);
  if (failed) {
    failed[1].focus();
    return;
  }

  const emailValue = email.value.trim();
  const codeValue = normalize(code.value);
  const reason = chosenReason();
  const text = details.value.trim();
  const sentKey = `${codeValue}|${emailValue.toLowerCase()}`;

  // A person fills the visible boxes only. Look sent, send nothing.
  if ($("website").value) {
    showSent(emailValue);
    return;
  }

  if (sentRecently(sentKey)) {
    showError(null, $("formError"),
      "You already sent a request for this code from this email today. We'll answer within 0 to 7 days, and sending it again won't make it faster.");
    return;
  }

  send.disabled = true;
  send.textContent = "Sending…";
  try {
    const response = await fetch(WEBHOOK, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload(emailValue, codeValue, reason, text)),
    });
    if (response.status === 429) throw new Error("busy");
    if (!response.ok) throw new Error(`status ${response.status}`);
    rememberSent(sentKey);
    showSent(emailValue);
  } catch (error) {
    showError(null, $("formError"), error.message === "busy"
      ? "Too many requests are coming in right now. Wait a few minutes, then press Send again."
      : "Your request couldn't be sent. Check your internet connection and try again. If it keeps failing, wait a few minutes or try another browser. Emailing us won't get you a key.");
  } finally {
    send.disabled = false;
    send.textContent = "Send request";
  }
});

// ---------------------------------------------------------------- As you type

code.addEventListener("blur", () => {
  const value = normalize(code.value);
  if (isCode(value)) code.value = shown(value);
  if (code.value.trim()) checkCode();
});
code.addEventListener("input", () => {
  if (code.getAttribute("aria-invalid") === "true" && isCode(normalize(code.value))) checkCode();
});
email.addEventListener("blur", () => email.value.trim() && checkEmail());
email.addEventListener("input", () => email.getAttribute("aria-invalid") === "true" && checkEmail());
details.addEventListener("input", () => {
  updateCount();
  if (details.getAttribute("aria-invalid") === "true" && detailsLength() >= MIN_DETAILS) checkDetails();
});
agree.addEventListener("change", () => agree.checked && checkAgree());
$("reasons").addEventListener("change", () => {
  $("detailsLabel").textContent = REASONS[chosenReason()].question;
  checkReason();
});

updateCount();
