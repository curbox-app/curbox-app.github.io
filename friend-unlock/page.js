// The friend unlock page: a list of friends, each with the key made from the secret picked
// for them, and the phrases made for them. Everything stays in this browser. The page's
// security policy blocks every network request, so none of it can leave.
import {
  UNLOCK_MINUTES, VALID_MINUTES, MIN_SECRET, MIN_PASSWORD,
  isKey, keyFromSecret, checkOf, setupCode, makePhrase, formatMinutes,
  lockBackup, openBackup, BackupError
} from "./format.js";

const $ = (id) => document.getElementById(id);
const STORE = "curbox-friend-unlock";
const MAX_HISTORY = 20;
const MAX_NAME = 60;
const canShare = typeof navigator.share === "function";

/**
 * @typedef {{ text: string, lengthIndex: number, endsAt: number, madeAt: number }} Made
 * @typedef {{ id: string, name: string, key: string, check: string, counter: number,
 *   saved: boolean, added: number, used: number, history: Made[] }} Friend
 */

/** @type {Friend[]} */
let friends = [];
/** @type {Friend | null} */
let current = null;
/** Set when the secret form is checking a link from a phone this page does not know. */
let linkMode = false;

// ---------------------------------------------------------------- Storage

function storageWorks() {
  try {
    localStorage.setItem(`${STORE}-test`, "1");
    localStorage.removeItem(`${STORE}-test`);
    return true;
  } catch {
    return false; // Some private tabs.
  }
}
const canSave = storageWorks();

function save() {
  if (!canSave) return;
  const stored = friends.filter((friend) => friend.saved).map(
    ({ id, name, key, counter, added, used, history }) => ({ id, name, key, counter, added, used, history }));
  try {
    localStorage.setItem(STORE, JSON.stringify({ version: 1, friends: stored }));
  } catch {
    setNotice("This browser would not save your friends. Make a backup below.");
  }
}

const cleanName = (name) => String(name ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
const wholeNumber = (value, fallback) => (Number.isFinite(value) ? Math.floor(value) : fallback);
const newId = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;

/** Builds a friend from stored or restored data, which may be old or edited by hand. */
async function toFriend(data, saved) {
  return {
    id: typeof data.id === "string" ? data.id : newId(),
    name: cleanName(data.name) || nextDefaultName(),
    key: data.key,
    check: await checkOf(data.key),
    counter: ((wholeNumber(data.counter, randomCounter()) % 16) + 16) % 16,
    saved,
    added: wholeNumber(data.added, Date.now()),
    used: wholeNumber(data.used, 0),
    history: (Array.isArray(data.history) ? data.history : [])
      .filter((made) => typeof made?.text === "string" && UNLOCK_MINUTES[made.lengthIndex] !== undefined)
      .map(({ text, lengthIndex, endsAt, madeAt }) => ({
        text, lengthIndex, endsAt: wholeNumber(endsAt, 0), madeAt: wholeNumber(madeAt, 0)
      }))
      .slice(0, MAX_HISTORY)
  };
}

/** Reads saved friends and keeps the unsaved ones this tab already has. */
async function load() {
  let stored = [];
  try {
    stored = JSON.parse(localStorage.getItem(STORE) ?? "null")?.friends ?? [];
  } catch {
    stored = [];
  }
  const loaded = [];
  for (const data of Array.isArray(stored) ? stored : []) {
    if (isKey(data?.key) && !loaded.some((friend) => friend.key === data.key)) {
      loaded.push(await toFriend(data, true));
    }
  }
  const unsaved = friends.filter((friend) => !friend.saved && !loaded.some((other) => other.key === friend.key));
  friends = [...loaded, ...unsaved];
  current = friends.find((friend) => friend.key === current?.key) ?? null;
}

function nextDefaultName() {
  let number = friends.length + 1;
  while (friends.some((friend) => friend.name === `Friend ${number}`)) number++;
  return `Friend ${number}`;
}

const randomCounter = () => crypto.getRandomValues(new Uint8Array(1))[0] % 16;

/** Each phrase works once, so asking for the same thing twice must give a new phrase. */
function nextCounter(friend) {
  friend.counter = (friend.counter + 1) % 16;
  return friend.counter;
}

// ---------------------------------------------------------------- Small helpers

/** Links sent from a paired phone end with the check of its key. */
function linkCheck() {
  return /^#([0-9a-f]{4})$/.exec(location.hash)?.[1] ?? null;
}

function formatEnd(time) {
  const end = new Date(time);
  const options = { hour: "numeric", minute: "2-digit" };
  if (end.toDateString() !== new Date().toDateString()) options.weekday = "long";
  return end.toLocaleString(undefined, options);
}

function whatItGives(lengthIndex) {
  const minutes = UNLOCK_MINUTES[lengthIndex];
  return minutes === 0 ? "Turns the block off" : `Gives ${formatMinutes(minutes)}`;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function copy(button, text) {
  const label = button.dataset.label ??= button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied";
  } catch {
    button.textContent = "Hold the text to copy it";
  }
  setTimeout(() => { button.textContent = label; }, 2000);
}

async function share(text) {
  try {
    await navigator.share({ text });
  } catch {
    // They closed the share sheet.
  }
}

/** Runs slow work with the button showing that something is happening. */
async function busy(button, work) {
  const label = button.textContent;
  button.disabled = true;
  button.textContent = "One moment";
  try {
    return await work();
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

function setNotice(text) {
  $("notice").textContent = text ?? "";
  $("notice").hidden = !text;
}

function showError(id, text) {
  $(id).textContent = text ?? "";
  $(id).hidden = !text;
}

// ---------------------------------------------------------------- Views

function showView(name, focus) {
  for (const view of ["secretView", "friendView"]) $(view).hidden = view !== name;
  renderBar();
  if (focus) $(name).querySelector("h2").focus();
}

function renderBar() {
  const bar = $("friendBar");
  bar.replaceChildren();
  bar.hidden = friends.length === 0;
  const onFriend = !$("friendView").hidden;
  for (const friend of friends) {
    const tab = element("button", "tab", friend.name);
    tab.type = "button";
    tab.setAttribute("aria-pressed", String(onFriend && friend === current));
    if (!friend.saved) tab.append(element("span", "tab__flag", "not saved"));
    tab.addEventListener("click", () => {
      setNotice(null);
      select(friend, { focus: true });
    });
    bar.append(tab);
  }
  const add = element("button", "tab tab--add", "+ New friend");
  add.type = "button";
  add.setAttribute("aria-pressed", String(!$("secretView").hidden && !linkMode));
  add.addEventListener("click", () => {
    setNotice(null);
    showSecretForm(false, true);
  });
  bar.append(add);
  renderBackup();
}

/** The secret form sets up a new friend, or checks a link from a phone this page does not know. */
function showSecretForm(forLink, focus) {
  linkMode = forLink;
  $("secretForm").reset();
  $("secret").type = "password";
  // Lets a password manager keep each secret under the friend's name.
  $("secret").autocomplete = forLink ? "current-password" : "new-password";
  $("save").checked = canSave;
  $("save").disabled = !canSave;
  $("saveNote").textContent = canSave
    ? "Leave this off if you are on your friend's phone."
    : "This browser does not let pages save anything, so this friend lasts until you close the page.";
  showError("secretError", null);
  $("secretTitle").textContent = forLink ? "Type your secret" : friends.length ? "Set up a new friend" : "Set up your friend";
  $("secretIntro").textContent = forLink
    ? "This link is from a friend's phone that you set up before, but this device does not know them yet. Type the secret you picked for them."
    : "Pick a secret your friend would not guess. This page turns it into a setup code for their phone. Use a different secret for each friend.";
  $("secretHelp").textContent = forLink
    ? "The same secret you typed when you set them up."
    : `${MIN_SECRET} or more letters. Keep it to yourself: anyone who knows it can make phrases for them.`;
  $("secretButton").textContent = forLink ? "Continue" : "Make the setup code";
  $("forgot").hidden = !forLink;
  $("restoreHint").hidden = forLink || friends.length > 0;
  $("cancelSecret").hidden = friends.length === 0;
  showView("secretView", focus);
}

/** Shows a friend's name and whether they are saved. Saves nothing, so other tabs can call it. */
function renderFriendHeader(friend) {
  $("friendName").textContent = friend.name;
  $("unsaved").hidden = friend.saved;
  $("saveFriend").hidden = !canSave;
  for (const node of document.querySelectorAll(".js-name")) node.textContent = friend.name;
}

async function select(friend, { openSetup = false, focus = false } = {}) {
  // Choices made for one friend, like turning a block off, must not carry over to the next.
  if (friend !== current) $("phraseForm").reset();
  current = friend;
  friend.used = Date.now();
  save();
  renderFriendHeader(friend);
  $("renameForm").hidden = true;
  $("friendActions").hidden = false;
  const code = await setupCode(friend.key);
  const codeView = $("setupCode");
  codeView.replaceChildren(...code.split("-").map((group) => element("span", null, group)));
  codeView.dataset.code = code;
  $("setup").open = openSetup;
  $("setupNew").hidden = !openSetup;
  $("ticket").hidden = true;
  renderHistory();
  showView("friendView", focus);
}

function renderHistory() {
  const list = $("historyList");
  list.replaceChildren();
  const history = current?.history ?? [];
  $("history").hidden = history.length === 0;
  $("historyCount").textContent = String(history.length);
  const now = Date.now();
  for (const made of history) {
    const ended = made.endsAt <= now;
    const row = element("li", ended ? "made made--ended" : "made");
    const text = element("span", "made__words", made.text);
    const info = element("span", "made__info",
      `${whatItGives(made.lengthIndex)} · ${ended ? "expired" : `works until ${formatEnd(made.endsAt)}`}`);
    row.append(text, info);
    if (!ended) {
      const button = element("button", "textbtn", "Copy");
      button.type = "button";
      button.addEventListener("click", () => copy(button, made.text));
      row.append(button);
    }
    list.append(row);
  }
}

function showTicket(made) {
  const words = made.text.split(" ");
  $("phraseWords").replaceChildren(...words.map((word, index) => {
    const item = element("li");
    item.append(element("span", "ticket__n", String(index + 1)), element("span", "ticket__word", word));
    return item;
  }));
  $("phraseWords").dataset.phrase = made.text;
  const minutes = UNLOCK_MINUTES[made.lengthIndex];
  const use = minutes === 0 ? "Lets them turn the block off." : `Gives ${formatMinutes(minutes)}.`;
  $("phraseInfo").textContent = `${use} Works one time, until ${formatEnd(made.endsAt)}.`;
  $("ticket").hidden = false;
  $("ticket").scrollIntoView({ block: "nearest", behavior: "smooth" });
}

/** Picks what to show from the link the page was opened with. */
async function route() {
  const check = linkCheck();
  if (check) {
    const match = friends.find((friend) => friend.check === check);
    if (match) {
      await select(match);
      setNotice(`${match.name} sent this link. Make them a phrase below.`);
    } else {
      showSecretForm(true, false);
    }
    return;
  }
  if (friends.length) {
    const recent = friends.reduce((best, friend) => (friend.used > best.used ? friend : best));
    await select(current ?? recent);
  } else {
    showSecretForm(false, false);
  }
}

// ---------------------------------------------------------------- Secret form

$("secretForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  showError("secretError", null);
  const secret = $("secret").value;
  if (secret.trim().length < MIN_SECRET) {
    showError("secretError", `Use ${MIN_SECRET} or more letters.`);
    return;
  }
  await busy($("secretButton"), async () => {
    const key = await keyFromSecret(secret);
    const check = await checkOf(key);
    if (linkMode && check !== linkCheck()) {
      showError("secretError", "This is not the secret you used to set up their phone. Try again.");
      return;
    }
    const existing = friends.find((friend) => friend.key === key);
    if (existing) {
      if (!existing.saved && $("save").checked && canSave) existing.saved = true;
      await select(existing, { focus: true });
      setNotice(linkMode
        ? `${existing.name} sent this link. Make them a phrase below.`
        : `This secret is already set up as ${existing.name}. To add someone new, pick a different secret.`);
      return;
    }
    const friend = await toFriend({ name: $("name").value, key }, $("save").checked && canSave);
    friends.push(friend);
    save();
    // A phone that sent a link already has the setup code.
    await select(friend, { openSetup: !linkMode, focus: true });
    setNotice(linkMode ? `${friend.name} sent this link. Make them a phrase below.` : null);
  });
});

$("showSecret").addEventListener("change", (event) => {
  $("secret").type = event.target.checked ? "text" : "password";
});

$("startOver").addEventListener("click", () => showSecretForm(false, true));
$("cancelSecret").addEventListener("click", () => {
  if (friends.length) select(current ?? friends[0], { focus: true });
});

// ---------------------------------------------------------------- One friend

$("phraseForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!current) return;
  const friend = current;
  const form = new FormData(event.target);
  const lengthIndex = Number(form.get("length"));
  const validMinutes = VALID_MINUTES[Number(form.get("valid"))];
  const now = Date.now();
  const phrase = await makePhrase(friend.key, lengthIndex, validMinutes, nextCounter(friend), now);
  const made = { text: phrase.text, lengthIndex, endsAt: phrase.endsAt, madeAt: now };
  friend.history = [made, ...friend.history].slice(0, MAX_HISTORY);
  save();
  showTicket(made);
  renderHistory();
});

// A phrase made for other choices would be confusing next to the new ones.
$("phraseForm").addEventListener("change", () => { $("ticket").hidden = true; });

$("copyPhrase").addEventListener("click", (event) =>
  copy(event.currentTarget, $("phraseWords").dataset.phrase));
$("sharePhrase").addEventListener("click", () => share($("phraseWords").dataset.phrase));
$("copySetup").addEventListener("click", (event) => copy(event.currentTarget, $("setupCode").dataset.code));
// The phone finds the code anywhere in the message, so it can come with a few words.
$("shareSetup").addEventListener("click", () =>
  share(`Here is your setup code for Curbox: ${$("setupCode").dataset.code}`));

$("saveFriend").addEventListener("click", () => {
  if (!current) return;
  current.saved = true;
  save();
  renderFriendHeader(current);
  renderBar();
});

$("renameButton").addEventListener("click", () => {
  $("renameInput").value = current?.name ?? "";
  $("renameForm").hidden = false;
  $("friendActions").hidden = true;
  $("renameInput").focus();
  $("renameInput").select();
});

$("renameForm").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!current) return;
  current.name = cleanName($("renameInput").value) || current.name;
  save();
  select(current);
});

$("renameCancel").addEventListener("click", () => {
  $("renameForm").hidden = true;
  $("friendActions").hidden = false;
});

$("removeFriend").addEventListener("click", () => {
  if (!current) return;
  const sure = confirm(`Remove ${current.name} from this device? To get them back later, type the secret you picked for them, or restore a backup.`);
  if (!sure) return;
  friends = friends.filter((friend) => friend !== current);
  current = null;
  save();
  setNotice(null);
  route();
});

$("clearHistory").addEventListener("click", () => {
  if (!current) return;
  current.history = [];
  save();
  renderHistory();
});

// ---------------------------------------------------------------- Backups

function renderBackup() {
  const count = friends.length;
  $("backupMake").hidden = count === 0;
  $("backupEmpty").hidden = count > 0;
  $("backupCount").textContent = count === 1 ? "your 1 friend" : `all ${count} of your friends`;
  $("forgetAll").hidden = count === 0;
}

function backupText(code) {
  const made = new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
  return [
    "Curbox friend unlock backup",
    `Made on ${made}. Open it at https://curbox.app/friend-unlock/ with the password you picked.`,
    "",
    code,
    ""
  ].join("\n");
}

/** Locks every friend on the page with the backup password, or says why it cannot. */
async function makeBackup() {
  showError("backupError", null);
  $("backupDone").hidden = true;
  const password = $("backupPassword").value;
  if (password.length < MIN_PASSWORD) {
    showError("backupError", `Use a password with ${MIN_PASSWORD} or more characters.`);
    $("backupPassword").focus();
    return null;
  }
  const code = await lockBackup(friends.map(({ name, key, counter }) => ({ name, key, counter })), password);
  return backupText(code);
}

function backupDone(text) {
  $("backupDone").textContent = text;
  $("backupDone").hidden = false;
}

$("downloadBackup").addEventListener("click", (event) => busy(event.currentTarget, async () => {
  const text = await makeBackup();
  if (!text) return;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  link.download = `curbox-friends-backup-${new Date().toISOString().slice(0, 10)}.txt`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  backupDone("Saved. Keep the file and the password somewhere safe, like a password manager. You need both to open it.");
}));

$("copyBackup").addEventListener("click", (event) => busy(event.currentTarget, async () => {
  const text = await makeBackup();
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    backupDone("Copied. Paste it into a note or a password manager, and keep the password too.");
  } catch {
    showError("backupError", "This browser would not copy it. Use Download instead.");
  }
}));

$("showBackupPassword").addEventListener("change", (event) => {
  $("backupPassword").type = event.target.checked ? "text" : "password";
});

$("restoreFile").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  $("restoreText").value = await file.text();
  $("restoreFileName").textContent = file.name;
  $("restorePassword").focus();
});

$("restoreForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  showError("restoreError", null);
  await busy($("restoreButton"), async () => {
    let restored;
    try {
      restored = await openBackup($("restoreText").value, $("restorePassword").value);
    } catch (error) {
      const reason = error instanceof BackupError ? error.reason : "notBackup";
      showError("restoreError", reason === "wrongPassword"
        ? "The password is not right for this backup, or the backup was changed. Try again."
        : "This is not a friend unlock backup. Choose the file again, or paste all of the text.");
      return;
    }
    let added = 0;
    let first = null;
    for (const data of restored) {
      const existing = friends.find((friend) => friend.key === data.key);
      if (existing) {
        existing.saved = existing.saved || canSave;
        first ??= existing;
        continue;
      }
      const friend = await toFriend(data, canSave);
      friends.push(friend);
      first ??= friend;
      added++;
    }
    save();
    $("restoreForm").reset();
    $("restoreFileName").textContent = "";
    renderBar();
    const already = restored.length - added;
    let message;
    if (restored.length === 0) {
      message = "This backup has no friends in it.";
    } else if (added === 0) {
      message = already === 1 ? "This friend was already here." : `All ${already} friends were already here.`;
    } else {
      message = added === 1 ? "Added 1 friend." : `Added ${added} friends.`;
      if (already) message += already === 1 ? " 1 was already here." : ` ${already} were already here.`;
    }
    if (first) {
      await select(first, { focus: true });
      $("tool").scrollIntoView({ block: "start", behavior: "smooth" });
    }
    setNotice(message);
  });
});

$("forgetAll").addEventListener("click", () => {
  const sure = confirm("Remove all your friends from this device? Make a backup first if you want them back.");
  if (!sure) return;
  friends = [];
  current = null;
  try {
    localStorage.removeItem(STORE);
  } catch {
    // Nothing was saved.
  }
  setNotice("Removed everything from this device.");
  showSecretForm(false, false);
});

// ---------------------------------------------------------------- Start

function addChips(container, name, minutes, selected) {
  minutes.forEach((value, index) => {
    const label = document.createElement("label");
    const input = document.createElement("input");
    if (value === 0) label.className = "chip--off";
    input.type = "radio";
    input.name = name;
    input.value = String(index);
    input.checked = input.defaultChecked = value === selected;
    label.append(input, element("span", null, value === 0 ? "Turn the block off" : formatMinutes(value)));
    container.append(label);
  });
}

// Another tab changed the saved friends. This only draws, and never saves, so two open tabs
// cannot keep answering each other.
window.addEventListener("storage", async (event) => {
  if (event.key !== null && event.key !== STORE) return;
  const shown = current;
  await load();
  if (!$("friendView").hidden && shown && !current) {
    // This friend was removed in the other tab.
    if (friends.length) {
      current = friends[0];
      await select(current);
    } else {
      showSecretForm(false, false);
    }
    return;
  }
  if (current) {
    renderFriendHeader(current);
    renderHistory();
  }
  renderBar();
});

window.addEventListener("hashchange", () => {
  setNotice(null);
  route();
});

async function start() {
  addChips($("lengths"), "length", UNLOCK_MINUTES, 15);
  addChips($("validity"), "valid", VALID_MINUTES, 30);
  for (const id of ["sharePhrase", "shareSetup"]) $(id).hidden = !canShare;
  if (!canSave) $("noStorage").hidden = false;
  await load();
  await route();
  $("tool").setAttribute("aria-busy", "false");
}

if (globalThis.crypto?.subtle) {
  start();
} else {
  $("unsupported").hidden = false;
  $("tool").hidden = true;
}
