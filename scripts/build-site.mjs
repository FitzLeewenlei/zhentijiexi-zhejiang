import { cp, copyFile, mkdir, rm } from "node:fs/promises";

const rootFiles = [
  "index.html",
  "app.js",
  "account.js",
  "wordcard.js",
  "icons.js",
  "styles.css",
  "zhejiang.css",
  "study-abroad-2019.png"
];

await rm("dist", { recursive: true, force: true });
await mkdir("dist", { recursive: true });

for (const file of rootFiles) {
  try {
    await copyFile(file, "dist/" + file);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

for (const directory of ["data", "dict"]) {
  await cp(directory, "dist/" + directory, { recursive: true });
}

console.log("Built Zhejiang exam-analysis website into dist/");
