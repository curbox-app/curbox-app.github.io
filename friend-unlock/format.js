// The phrase format, shared with FriendUnlock.kt in the Curbox Android app, which explains it.
// Phones already paired depend on every value here, so change both together or not at all.
// This file has no page code in it, so tests can run it as it is.

// The 0 is a phrase that turns a block off, which a phrase with a time cannot do.
export const UNLOCK_MINUTES = [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720, 1440, 0];
export const VALID_MINUTES = [10, 30, 60, 360, 1440, 4320];
const SLOT_MS = 5 * 60 * 1000;
const TAG_BITS = 21;
const DETAILS_BITS = 19;
const SALT = "curbox-friend-unlock-v1";
const ROUNDS = 600000;
export const MIN_SECRET = 8;
// Short, friendly words from the BIP 39 English list (MIT). Same order as friend_unlock_words.txt.
export const WORDS = `
able about above acid act actor adapt add admit adult again age agent agree ahead aim air aisle alarm album
alert alien all alley allow alone alpha also alter among angle ankle any apart apple april arch area arena
argue arm armor arrow art ask asset atom audit aunt auto avoid awake aware away axis baby bacon badge bag ball
bar base basic beach bean beef begin below belt bench best bid bike bind bird birth black blast bless blind
blue blur blush board boat body boil bone bonus book boost boss box brain brand brass brave bread brick brief
bring brisk broom brown brush buddy build bulb bulk burst bus busy buyer buzz cabin cable cage cake call calm
camp can canal candy canoe car card cargo carry cart case cash cat catch cause cave chair chalk chase chat
cheap check chef chest chief child chunk churn city civil claim clap claw clay clean clerk click cliff climb
clip clock clog close cloth cloud clown club clump coach coast code coil coin color come comic cook cool copy
coral core corn cost couch cover crack craft cram crane crawl cream creek crew crisp crop cross crowd crush
cube cup curve cute cycle dad damp dance dash dawn day deal deer defy delay deny depth desk dial diary dice
diet dirt dish dizzy dog doll donor door dose dove draft drama draw dream dress drift drill drink drip drive
drop drum dry duck dune dust duty eager eagle early earn earth east easy echo edge edit egg eight elbow elder
elite else empty enact end enjoy enter entry equal equip era erase erupt essay evoke exact exist exit extra
eye face fade faint faith fall false fame fan fancy farm fee feed feel fence fetch few fiber field file film
final find fine fire firm first fish fit fix flag flame flash flat flee flip float flock floor fluid flush fly
foam focus fog foil fold food foot force fork forum found fox frame fresh frog front frost frown fruit fuel
fun funny gain game gap gas gasp gate gauge gaze genre ghost giant gift give glad glare glass glide globe
glory glove glow glue goat gold good goose gown grab grace grain grant grape grass great green grid grit group
grow grunt guard guess guide gym habit hair half hand happy hard hat have hawk head heart heavy hello help hen
hero high hill hint hip hire hobby hold hole home honey hood hope horn horse host hotel hour hover hub huge
human humor hunt hurry ice icon idea idle image inch index inner input into iron issue item ivory jar jazz
jeans jelly jewel job join joke joy judge juice jump just keen keep key kick kid kind kiss kit kite kiwi knee
knock know lab label labor lady lake lamp large later latin laugh lava law lawn layer leaf learn leave left
leg legal lemon lend lens level life lift light like limb limit link lion list live load loan local lock logic
long loop loud love loyal lucky lunar lunch magic mail main major make man mango maple march mask mass match
math maze mean meat medal media melt menu mercy merge merit merry mesh metal milk mimic mind minor miss mix
mixed model mom month moon moral more motor mouse move movie much mule music must myth name near neck need
nerve nest net never news next nice night noble noise north nose note novel now nurse nut oak obey occur ocean
off offer often oil okay old olive omit once one onion only open opera orbit order organ other outer oval oven
over own owner ozone pact page pair palm panda panel paper park party pass patch path pause pave peace pear
pen pet phone photo piano piece pig pilot pink pipe pitch pizza place plate play pluck plug poem poet point
polar pole pond pony pool post power price pride print prize proof proud pull pulp pulse pupil puppy purse
push put quick quit quiz quote race rack radar radio rail rain raise rally ramp ranch range rapid rare rate
raven raw ready real relax rely renew rent rib rice rich ride ridge right rigid ring risk rival river road
roast robot roof room rose rough round route royal rug rule run rural safe sail salad salon salt same sand
sauce save say scale scan scene scout scrap scrub sea seat seed seek sell sense setup seven shaft share shed
shell shift shine ship shoe shop short shrug shy side sight sign silk silly since sing siren six size skate
ski skill skin skirt slab sleep slice slide slim slot slow slush small smart smile snack snake snap sniff snow
soap sock soda soft solar solid solve song soon sorry sort soul sound soup south space spare spawn speak speed
spell spend spice spike spin split spoil spoon sport spot spray spy staff stage stamp stand start state stay
steak steel stem step stick still sting stock stone stool story stove stuff style such sugar suit sun sunny
super sure surge swamp swap swarm swear sweet swift swim swing syrup table tag tail talk tank tape task taste
taxi teach team tell ten tent term test text thank that theme then there they thing this three throw thumb
tide tiger tilt time tiny tip tired title toast today toe token tone tool tooth top topic torch toss total
tower town toy track trade train trap tray treat tree trend trial tribe trick trim trip truck true truly trust
truth try tube tuna turn twice twin twist two type uncle under undo unit until upon upper upset urban urge
usage use used usual vague valid valve van vapor vast vault venue verb very video view visa visit vital vivid
vocal voice void vote wage wagon wait walk wall want warm wash wasp waste water wave way wear web west wet
whale what wheat wheel when where wide width wife wild will win wine wing wink wire wise wish wolf woman wood
wool word work world worry worth wrap wrist yard year you young youth zebra zero zone zoo
`.trim().split(/\s+/);

const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex) => Uint8Array.from(hex.match(/../g), (pair) => parseInt(pair, 16));

export const isKey = (key) => typeof key === "string" && /^[0-9a-f]{32}$/.test(key);

/** Slow on purpose, so a setup code is no shortcut to guessing the secret. */
export async function keyFromSecret(secret) {
  const text = secret.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(text), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(SALT), iterations: ROUNDS }, base, 128);
  return toHex(new Uint8Array(bits));
}

/** Links sent from a paired phone end with this, so the page can tell which friend sent them. */
export async function checkOf(key) {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", fromHex(key))).slice(0, 2));
}

export async function setupCode(key) {
  return (key + await checkOf(key)).match(/.{4}/g).join("-");
}

/** The first bits of the HMAC of the message. */
async function hmac(key, message, bits) {
  const hmacKey = await crypto.subtle.importKey("raw", fromHex(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const hash = await crypto.subtle.sign("HMAC", hmacKey, new TextEncoder().encode(message));
  return new DataView(hash).getUint32(0) >>> (32 - bits);
}

export async function makePhrase(key, lengthIndex, validMinutes, counter, now) {
  const endSlot = Math.ceil((now + validMinutes * 60000) / SLOT_MS);
  const tag = await hmac(key, `phrase:${lengthIndex}:${endSlot}:${counter}`, TAG_BITS);
  const details = (lengthIndex << 15) | ((endSlot % 2048) << 4) | counter;
  // 40 bits is too long for bitwise operators, so the rest is plain arithmetic.
  let number = (details ^ await hmac(key, `mask:${tag}`, DETAILS_BITS)) * 2 ** TAG_BITS + tag;
  const words = [];
  for (let i = 0; i < 4; i++) {
    words.unshift(WORDS[number % 1024]);
    number = Math.floor(number / 1024);
  }
  return { text: words.join(" "), endsAt: endSlot * SLOT_MS };
}

export function formatMinutes(minutes) {
  if (minutes < 60) return `${minutes} minutes`;
  const [amount, unit] = minutes < 1440 ? [minutes / 60, "hour"] : [minutes / 1440, "day"];
  return `${amount} ${unit}${amount === 1 ? "" : "s"}`;
}

// Backups. Only this page reads them, so they can change, as long as old ones still open.
// A backup holds keys, which make phrases, so it is locked with a password. That also keeps
// a setup code from being turned into a backup by hand, which would let a friend make phrases.

const BACKUP_TAG = "CURBOX-FRIENDS-1.";
const BACKUP_ROUNDS = 600000;
export const MIN_PASSWORD = 8;

const toBase64Url = (bytes) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromBase64Url = (text) =>
  Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));

async function backupKey(password, salt) {
  const base = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: BACKUP_ROUNDS },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** Friends here are { name, key, counter }. */
export async function lockBackup(friends, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify({ friends }));
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await backupKey(password, salt), plain));
  const bytes = new Uint8Array(salt.length + iv.length + sealed.length);
  bytes.set(salt);
  bytes.set(iv, salt.length);
  bytes.set(sealed, salt.length + iv.length);
  return BACKUP_TAG + toBase64Url(bytes);
}

export class BackupError extends Error {
  /** @param {"notBackup" | "wrongPassword"} reason */
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

/** Finds the backup in [text], which may be the whole file or a note it was pasted into. */
export async function openBackup(text, password) {
  const found = new RegExp(`${BACKUP_TAG.replace(".", "\\.")}([A-Za-z0-9_-]{40,})`).exec(text);
  if (!found) throw new BackupError("notBackup");
  let bytes;
  try {
    bytes = fromBase64Url(found[1]);
  } catch {
    throw new BackupError("notBackup");
  }
  let plain;
  try {
    plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.slice(16, 28) }, await backupKey(password, bytes.slice(0, 16)), bytes.slice(28));
  } catch {
    // A changed or cut off backup fails here too, but a wrong password is far more likely.
    throw new BackupError("wrongPassword");
  }
  const friends = JSON.parse(new TextDecoder().decode(plain)).friends;
  if (!Array.isArray(friends)) throw new BackupError("notBackup");
  return friends
    .filter((friend) => isKey(friend?.key))
    .map((friend) => ({
      name: String(friend.name ?? "").slice(0, 60),
      key: friend.key,
      counter: Number.isInteger(friend.counter) ? ((friend.counter % 16) + 16) % 16 : 0
    }));
}
