# Writing handlers

So, you wanna write a handler. Thank you! A handler is a single instance of a conversion tool with a simple interface, either a wrapper over some existing tool or a bit of custom code where the conversion is simple. Ideally, a handler should concern exactly one tool or one format implementation.

## Simple handler

Here is a basic handler example, which would be placed at `src/handlers/dummy.ts`:

```ts
import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import Formats from "src/Formats.ts";
import { changeExt } from "src/common/index.ts";

class dummyHandler implements FormatHandler {
  public readonly name = "dummy";
  public supportedFormats = [
    Formats.PNG.builder("png").lossless().fromTo(),
    Formats.GIF.builder("gif").to(),
  ];
  public ready = false;

  async init() {
    this.ready = true;
  }

  async doConvert(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    outputFormat: FileFormat,
  ): Promise<FileData[]> {
    const outputFiles: FileData[] = [];

    for (const inputFile of inputFiles) {
      throw new Error("unimplemented");
      outputFiles.push({
        name: changeExt(inputFile.name, outputFormat.extension),
        bytes: new Uint8Array(),
      });
    }

    return outputFiles;
  }
}

export default dummyHandler;
```

After that, make sure to add `dummy: {}` into the HANDLERS object in [src/handlers/index.ts](../src/handlers/index.ts) so it can be used in conversions. You might want to add this right away, as otherwise you'll get a type error.

## Considerations

Keep these things in mind as you write your handler:

- Pay attention to the naming convention. If the handler is named `dummy`, then the file should be `dummy.ts`, and the class should be `dummyHandler`.
- Your handler may run in a web worker, make sure your use of Web APIs is compatible.
- Check out `src/common` for commonly used helpers.
- The Formats builders first take modifiers (options, lossless) and then available destinations.
- Avoid [waterfalls](WATERFALLS.md).

## Logging

By accepting a fourth `ctx?: ConvertContext` parameter into `doConvert`, you can give nice messages for progress to the user (from [src/handlers/mediabunny.ts](../src/handlers/mediabunny.ts)):

```ts
// for each file
ctx?.log(`Processing ${inputFile.name}...`);

const progress = 0.5; // from 0 to 1
ctx?.progress(`Transcoding...`, progress); // careful with multiple files!
```

Don't use `console.log`, and keep the spammy output in the `debug` level.

## Graceful aborting

Usually your handler will be mercilessly killed as soon as the user clicks the Cancel button, but by checking `abortable` flag on your handler you can use `ctx?.checkpoint` (throws if aborted) or `ctx?.aborted` (returns true if aborted) in your code to abort carefully.

```ts
class piHandler implements FormatHandler {
  // snip!
  public abortable = true;
  async doConvert(/* snip. */) {
    // find the trillionth digit of pi
    for (let i = 0; i < 1e12; i++) {
      if (i % 10000 === 0) await ctx?.checkpoint();
      // or...
      if (i % 10000 === 0 && (await ctx?.aborted())) {
        this.cleanup();
        await ctx?.checkpoint();
      }
    }
  }
}
```

You can just spam checkpoints everywhere. Note that if your handler executes instantly there might not be any reason to be abortable.

## Settings

Your handler can accept setting per each conversion. Settings apply to the output. The default list of settings is in [src/Settings.ts](../src/Settings.ts) which will show up in the UI, but you may add your own custom settings that are specific to your handler.

```ts
import { resolveSize } from "src/common/canvas.ts";
import { numberOption } from "src/Settings.ts";

class catgirlHandler implements FormatHandler {
  // snips
  public supportedFormats = [
    // ...
    Formats.CATGIRL.builder("catgirl")
      .options({
        width: true,
        height: true,
        fluffiness: {
          category: "other",
          label: "Fluffening up degree",
          unit: "%",
          type: "number",
          min: 0,
          max: 100,
        },
      })
      .to(),
  ];
  async doConvert(/* snip */) {
    // helper for resizing, but you dont need to use it
    const { width, height } = resolveSize(canvas.width, canvas.height, ctx?.options);
    const fluffiness = numberOption(ctx?.options, "fluffiness");
  }
}
```
