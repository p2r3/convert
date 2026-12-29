import { DOMParser, Element, onErrorStopParsing } from "@xmldom/xmldom";
import Formats from "src/Formats.ts";
import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import { changeExt, decode, encode } from "src/common/index.ts";

// Spec: https://www.xspf.org/spec, JSON layout: https://www.xspf.org/jspf

/** Version 1 of the format still uses the version 0 namespace. */
const XSPF_NAMESPACE = "http://xspf.org/ns/0/";
const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";

/** An element inside an `<extension>`, in the same shape the JSON handlers use for XML. */
interface ExtensionNode {
  [attribute: string]: unknown;
  _tag: string;
  _children: (string | ExtensionNode)[];
}

/** Direct child elements of `parent` called `name`, ignoring ones from other namespaces. */
function childrenOf(parent: Element, name: string): Element[] {
  return Array.from(parent.childNodes).filter(
    (node): node is Element =>
      node instanceof Element &&
      node.localName === name &&
      node.namespaceURI === parent.namespaceURI,
  );
}

const textOf = (element: Element) => element.textContent ?? "";

function resolveUri(uri: string, base: string | undefined): string {
  if (!uri || URL.canParse(uri) || !URL.canParse(uri, base)) return uri;
  return new URL(uri, base).href;
}

function baseOf(element: Element): string | undefined {
  const parent = element.parentNode instanceof Element ? baseOf(element.parentNode) : undefined;
  const base = element.getAttributeNS(XML_NAMESPACE, "base")?.trim();
  return base ? resolveUri(base, parent) : parent;
}

const uriOf = (element: Element) => resolveUri(textOf(element).trim(), baseOf(element));

function readText(parent: Element, name: string): string | undefined {
  return childrenOf(parent, name).map(textOf)[0];
}

function readUri(parent: Element, name: string): string | undefined {
  return childrenOf(parent, name).map(uriOf)[0];
}

/** Reads a non-negative integer. Anything else is left out, since it has no valid JSPF value. */
function readInteger(parent: Element, name: string): number | undefined {
  const text = readText(parent, name)?.trim();
  return text !== undefined && /^\+?\d+$/.test(text) ? Number(text) : undefined;
}

/** An empty list becomes undefined, so that JSON.stringify leaves the key out. */
function nonEmpty<T>(items: T[]): T[] | undefined {
  return items.length ? items : undefined;
}

function readUris(parent: Element, name: string) {
  return nonEmpty(childrenOf(parent, name).map(uriOf));
}

function readLinks(parent: Element) {
  return nonEmpty(
    childrenOf(parent, "link").map((link) => ({ [link.getAttribute("rel") ?? ""]: uriOf(link) })),
  );
}

function readMeta(parent: Element) {
  return nonEmpty(
    childrenOf(parent, "meta").map((meta) => ({ [meta.getAttribute("rel") ?? ""]: textOf(meta) })),
  );
}

/** `<attribution>` mixes locations and identifiers, and their order matters. */
function readAttribution(playlist: Element) {
  const attribution = childrenOf(playlist, "attribution")[0];
  if (!attribution) return undefined;
  const items: Record<string, string>[] = [];
  for (const node of Array.from(attribution.childNodes)) {
    if (!(node instanceof Element) || node.namespaceURI !== playlist.namespaceURI) continue;
    if (node.localName === "location" || node.localName === "identifier")
      items.push({ [node.localName]: uriOf(node) });
  }
  return nonEmpty(items);
}

/** Child elements and text of `element`, without the whitespace used for indentation. */
function readExtensionBody(element: Element): (string | ExtensionNode)[] {
  const body: (string | ExtensionNode)[] = [];
  for (const node of Array.from(element.childNodes)) {
    if (node instanceof Element) {
      const attributes = Array.from(node.attributes).map((attr) => [attr.name, attr.value]);
      body.push({
        ...Object.fromEntries(attributes),
        _tag: node.tagName,
        _children: readExtensionBody(node),
      });
    } else if (node.nodeType === node.TEXT_NODE || node.nodeType === node.CDATA_SECTION_NODE) {
      const text = node.nodeValue ?? "";
      if (text.trim()) body.push(text);
    }
  }
  return body;
}

/** Groups extensions by application, as several may belong to the same one. */
function readExtensions(parent: Element) {
  const extensions = new Map<string, (string | ExtensionNode)[]>();
  for (const extension of childrenOf(parent, "extension")) {
    const application = extension.getAttribute("application") ?? "";
    const previous = extensions.get(application) ?? [];
    extensions.set(application, [...previous, ...readExtensionBody(extension)]);
  }
  return extensions.size ? Object.fromEntries(extensions) : undefined;
}

function readTrack(track: Element) {
  return {
    location: readUris(track, "location"),
    identifier: readUris(track, "identifier"),
    title: readText(track, "title"),
    creator: readText(track, "creator"),
    annotation: readText(track, "annotation"),
    info: readUri(track, "info"),
    image: readUri(track, "image"),
    album: readText(track, "album"),
    trackNum: readInteger(track, "trackNum"),
    duration: readInteger(track, "duration"),
    link: readLinks(track),
    meta: readMeta(track),
    extension: readExtensions(track),
  };
}

function xspfToJspf(xml: string) {
  const root = new DOMParser({ onError: onErrorStopParsing }).parseFromString(
    xml,
    "application/xml",
  ).documentElement;
  // Some programs forget the namespace, so a missing one is fine but a different one is not
  if (root?.localName !== "playlist" || (root.namespaceURI ?? XSPF_NAMESPACE) !== XSPF_NAMESPACE)
    throw new Error("Not an XSPF playlist: missing <playlist> root element.");

  return {
    playlist: {
      title: readText(root, "title"),
      creator: readText(root, "creator"),
      annotation: readText(root, "annotation"),
      info: readUri(root, "info"),
      location: readUri(root, "location"),
      identifier: readUri(root, "identifier"),
      image: readUri(root, "image"),
      date: readText(root, "date")?.trim(),
      license: readUri(root, "license"),
      attribution: readAttribution(root),
      link: readLinks(root),
      meta: readMeta(root),
      extension: readExtensions(root),
      track: childrenOf(root, "trackList")
        .flatMap((trackList) => childrenOf(trackList, "track"))
        .map(readTrack),
    },
  };
}

class xspfHandler implements FormatHandler {
  public readonly name = "xspf";
  public supportedFormats = [
    Formats.XSPF.builder("xspf").from(),
    // Not lossless: JSPF does not define how the XML inside extensions is represented
    Formats.JSPF.builder("jspf").to(),
  ];
  public ready = false;

  async init() {
    this.ready = true;
  }

  async doConvert(
    inputFiles: FileData[],
    _inputFormat: FileFormat,
    outputFormat: FileFormat,
  ): Promise<FileData[]> {
    return inputFiles.map((file) => ({
      name: changeExt(file.name, outputFormat.extension),
      bytes: encode(JSON.stringify(xspfToJspf(decode(file.bytes)), null, 2)),
    }));
  }
}

export default xspfHandler;
