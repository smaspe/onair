import { grouped, readCode } from "./model/code.js";
import { pull } from "./sync.js";

// The sync dialog: making a code, showing it, and joining the library of another browser.
// The code itself is in the library store, because the masthead reads it too.
export const pairing = () => ({
  typed: "",
  note: "",
  copied: false,

  // The library that a typed code or a link names, read and not yet joined. Joining replaces
  // or changes the shows of this browser, so the reader is asked first.
  found: null,

  // A link brought a code. The shelf read it from the address and opened this dialog.
  init() {
    if (!this.invited) return;
    this.typed = this.invited;
    this.invited = "";
    this.look();
  },

  get code() {
    return grouped(this.$store.library.code);
  },

  // The code is in the fragment of the link. A browser does not send the fragment to a server,
  // so the code reaches the page that opens the link and nothing else.
  get link() {
    return `${location.origin}/#sync=${this.code}`;
  },

  get mine() {
    return Object.keys(this.$store.library.shows).length;
  },
  get theirs() {
    return this.found.rows.filter((row) => !row.deleted).length;
  },

  async copy() {
    await navigator.clipboard.writeText(this.link);
    this.copied = true;
  },

  async look() {
    const code = readCode(this.typed);
    if (!code) return (this.note = "A sync code has 25 letters and digits.");
    if (code === this.$store.library.code)
      return (this.note = "This browser already syncs with this code.");

    this.note = "Reading the library…";
    try {
      this.found = { code, rows: await pull(code) };
      this.note = "";
    } catch {
      this.note = "The library could not be read. Try again.";
    }
  },

  async join(adding) {
    const { code, rows } = this.found;
    this.found = null;
    this.typed = "";
    await this.$store.library.join(code, rows, adding);
  },
});
