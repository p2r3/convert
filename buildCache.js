import puppeteer from "puppeteer";
import { preview } from "vite";

const minify = process.argv[3] === "--minify";

const outputPath = process.argv[2] || "cache.json";
// delete previous cache.json so regeneration is forced to happen
const outputFile = Bun.file(outputPath);
if (await outputFile.exists()) {
  await outputFile.delete();
}

const server = await preview({ logLevel: "silent", preview: { port: 0 } });

const TIMEOUT_MS = 10 * 60 * 1000;

const browser = await puppeteer.launch({
  headless: "new",
  protocolTimeout: TIMEOUT_MS,
  args: ["--no-sandbox", "--disable-setuid-sandbox"],
});

const page = await browser.newPage();

page.on("pageerror", (error) => console.error(error));
page.on("console", (msg) => {
  if (msg.type() === "error") console.error(msg.text());
});

try {
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => "formatsReady" in window);
  await page.evaluate(() => window.formatsReady);

  const cacheJSON = await page.evaluate((minify) => {
    if (minify) {
      return JSON.stringify(JSON.parse(window.printSupportedFormatCache()));
    }
    return window.printSupportedFormatCache();
  }, minify);

  await Bun.write(outputPath, cacheJSON);
} finally {
  await browser.close();
  await server.close();
}

console.log("All done.");
