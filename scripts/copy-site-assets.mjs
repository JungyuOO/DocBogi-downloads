import { copyFile, cp, writeFile } from "node:fs/promises";

const from = (relative) => new URL(relative, import.meta.url);
await Promise.all([
  cp(from("../media"), from("../dist/media"), { recursive: true }),
  cp(from("../vendor"), from("../dist/vendor"), { recursive: true }),
  copyFile(from("../user-guide.html"), from("../dist/user-guide.html")),
  copyFile(from("../nav.css"), from("../dist/nav.css")),
  writeFile(from("../dist/.nojekyll"), ""),
]);
