import type { RequirementsConfig } from "scripts/build/types";

export default [
  {
    name: "webview",
    url: "https://github.com/webview/webview/archive/refs/tags/0.12.0.tar.gz",
    hash: ["sha256", "e2c8d0bed3fcd13e624074448b7d3b1d0b0d03546a15839f17ee0013f2cba1db"],
    patches: ["no-show.patch"],
  },
  {
    name: "webview2",
    url: "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4314.35/microsoft.web.webview2.1.0.4314.35.nupkg",
    hash: ["sha256", "90778deb1b77e36292828b4b5833c9255c27533f40e0ddd55891ae718944edc4"],
  },
] satisfies RequirementsConfig;
