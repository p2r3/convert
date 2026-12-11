import Formats from "src/Formats.ts";
import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import type { ConvertContext } from "../ui/ProgressStore.ts";
import { changeExt, encode, ownedBytes } from "src/common/index.ts";

interface MimePart {
  headers: Map<string, string>;
  contentType: string;
  params: Map<string, string>;
  bytes: Uint8Array<ArrayBuffer>;
  contentId?: string;
  contentLocation?: string;
}

interface ParsedMhtml {
  rootHeaders: Map<string, string>;
  rootParams: Map<string, string>;
  parts: MimePart[];
}

interface ResourceIndex {
  byCid: Map<string, MimePart>;
  byLocation: Map<string, MimePart>;
}

const HTML_MIMES = new Set(["text/html", "application/xhtml+xml"]);
const JS_MIMES = new Set([
  "text/javascript",
  "application/javascript",
  "application/x-javascript",
  "application/ecmascript",
  "text/ecmascript",
]);
const EXTENSION_MIMES: Record<string, string> = {
  avif: "image/avif",
  bmp: "image/bmp",
  css: "text/css",
  gif: "image/gif",
  htm: "text/html",
  html: "text/html",
  ico: "image/vnd.microsoft.icon",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  js: "text/javascript",
  mjs: "text/javascript",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  png: "image/png",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  otf: "font/otf",
  woff: "font/woff",
  woff2: "font/woff2",
  webm: "video/webm",
  webp: "image/webp",
  xhtml: "application/xhtml+xml",
};

function bytesToLatin1(bytes: Uint8Array): string {
  let result = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    result += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return result;
}

function splitEntity(bytes: Uint8Array): { headerBytes: Uint8Array; body: Uint8Array } {
  let lineStart = 0;
  while (lineStart < bytes.length) {
    let lineEnd = lineStart;
    while (lineEnd < bytes.length && bytes[lineEnd] !== 10) lineEnd++;
    const trimmedEnd = lineEnd > lineStart && bytes[lineEnd - 1] === 13 ? lineEnd - 1 : lineEnd;
    if (trimmedEnd === lineStart) {
      const bodyStart = lineEnd < bytes.length ? lineEnd + 1 : lineEnd;
      return { headerBytes: bytes.subarray(0, lineStart), body: bytes.subarray(bodyStart) };
    }
    if (lineEnd >= bytes.length) break;
    lineStart = lineEnd + 1;
  }
  return { headerBytes: bytes, body: new Uint8Array(0) };
}

function parseHeaders(headerBytes: Uint8Array): Map<string, string> {
  const headers = new Map<string, string>();
  let lastName: string | undefined;
  for (const line of bytesToLatin1(headerBytes).split(/\r\n|\r|\n/)) {
    if (/^[ \t]/.test(line) && lastName !== undefined) {
      headers.set(lastName, `${headers.get(lastName) ?? ""} ${line.trim()}`);
      continue;
    }
    const colon = line.indexOf(":");
    if (colon <= 0) {
      lastName = undefined;
      continue;
    }
    const name = line.slice(0, colon).trim().toLowerCase();
    lastName = name;
    if (!headers.has(name)) headers.set(name, line.slice(colon + 1).trim());
  }
  return headers;
}

function splitOutsideQuotes(value: string): string[] {
  const parts: string[] = [];
  let current = "";
  let inQuote = false;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (char === "\\" && inQuote && i + 1 < value.length) {
      current += char + value[++i];
      continue;
    }
    if (char === '"') {
      inQuote = !inQuote;
      current += char;
      continue;
    }
    if (char === ";" && !inQuote) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts;
}

function unquoteParam(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replaceAll(/\\(.)/gs, "$1");
  }
  return trimmed;
}

function parseHeaderParams(value: string | undefined): {
  main: string;
  params: Map<string, string>;
} {
  const params = new Map<string, string>();
  if (value === undefined) return { main: "text/plain", params };
  const segments = splitOutsideQuotes(value);
  const main = (segments[0] ?? "").trim().toLowerCase();
  for (const segment of segments.slice(1)) {
    const eq = segment.indexOf("=");
    if (eq <= 0) continue;
    const name = segment.slice(0, eq).trim().toLowerCase();
    if (name && !params.has(name)) params.set(name, unquoteParam(segment.slice(eq + 1)));
  }
  return { main: main || "text/plain", params };
}

function normalizeCid(value: string | undefined): string | undefined {
  if (!value) return undefined;
  let result = value.trim();
  if (result.startsWith("<") && result.endsWith(">")) result = result.slice(1, -1).trim();
  return result || undefined;
}

function decodeUriSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function decodeBase64(body: Uint8Array): Uint8Array<ArrayBuffer> {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let clean = "";
  for (const char of bytesToLatin1(body)) {
    if (alphabet.includes(char) || char === "=") clean += char;
  }
  while (clean.length % 4 !== 0) clean += "=";
  const out = new Uint8Array((clean.length / 4) * 3);
  let pos = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const values = [0, 0, 0, 0];
    let padding = 0;
    for (let j = 0; j < 4; j++) {
      const char = clean[i + j];
      if (char === "=") {
        padding++;
      } else {
        values[j] = alphabet.indexOf(char);
      }
    }
    const triple = (values[0] << 18) | (values[1] << 12) | (values[2] << 6) | values[3];
    if (pos < out.length) out[pos++] = (triple >> 16) & 0xff;
    if (padding < 2 && pos < out.length) out[pos++] = (triple >> 8) & 0xff;
    if (padding < 1 && pos < out.length) out[pos++] = triple & 0xff;
  }
  return out.subarray(0, pos);
}

function hexValue(byte: number): number {
  if (byte >= 48 && byte <= 57) return byte - 48;
  if (byte >= 65 && byte <= 70) return byte - 55;
  if (byte >= 97 && byte <= 102) return byte - 87;
  return -1;
}

function decodeQuotedPrintable(body: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(body.length);
  let pos = 0;
  for (let i = 0; i < body.length; i++) {
    const byte = body[i];
    if (byte === 61 && i + 1 < body.length) {
      const next = body[i + 1];
      if (next === 13 && body[i + 2] === 10) {
        i += 2;
        continue;
      }
      if (next === 10 || next === 13) {
        i += 1;
        continue;
      }
      const high = hexValue(next);
      const low = i + 2 < body.length ? hexValue(body[i + 2]) : -1;
      if (high >= 0 && low >= 0) {
        out[pos++] = (high << 4) | low;
        i += 2;
        continue;
      }
    }
    out[pos++] = byte;
  }
  return out.subarray(0, pos);
}

function decodeTransferEncoding(
  body: Uint8Array,
  headers: Map<string, string>,
): Uint8Array<ArrayBuffer> {
  const encoding = (headers.get("content-transfer-encoding") ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  switch (encoding) {
    case "base64":
      return decodeBase64(body);
    case "quoted-printable":
      return decodeQuotedPrintable(body);
    default:
      return new Uint8Array(body);
  }
}

function stripTrailingLineBreak(bytes: Uint8Array): Uint8Array {
  if (bytes.length >= 2 && bytes[bytes.length - 2] === 13 && bytes[bytes.length - 1] === 10) {
    return bytes.subarray(0, bytes.length - 2);
  }
  const last = bytes[bytes.length - 1];
  if (last === 10 || last === 13) return bytes.subarray(0, bytes.length - 1);
  return bytes;
}

function splitMultipart(body: Uint8Array, boundary: string): Uint8Array[] {
  const delimiter = `--${boundary}`;
  const segments: Uint8Array[] = [];
  let segmentStart = -1;
  let lineStart = 0;
  while (lineStart <= body.length) {
    let lineEnd = lineStart;
    while (lineEnd < body.length && body[lineEnd] !== 10) lineEnd++;
    const nextLineStart = lineEnd < body.length ? lineEnd + 1 : body.length;
    const contentEnd = lineEnd > lineStart && body[lineEnd - 1] === 13 ? lineEnd - 1 : lineEnd;
    const line = bytesToLatin1(body.subarray(lineStart, contentEnd)).trimEnd();
    const isDelimiter = line === delimiter;
    const isCloseDelimiter = line === `${delimiter}--`;
    if (isDelimiter || isCloseDelimiter) {
      if (segmentStart >= 0) {
        segments.push(stripTrailingLineBreak(body.subarray(segmentStart, lineStart)));
      }
      segmentStart = isCloseDelimiter ? -1 : nextLineStart;
      if (isCloseDelimiter) break;
    }
    if (lineEnd >= body.length) break;
    lineStart = nextLineStart;
  }
  if (segmentStart >= 0 && segmentStart < body.length) {
    segments.push(body.subarray(segmentStart));
  }
  return segments;
}

function parseMhtml(bytes: Uint8Array): ParsedMhtml {
  let rootHeaders: Map<string, string> | undefined;
  let rootParams: Map<string, string> | undefined;

  const collect = (entityBytes: Uint8Array, depth: number): MimePart[] => {
    const { headerBytes, body } = splitEntity(entityBytes);
    const headers = parseHeaders(headerBytes);
    const { main: contentType, params } = parseHeaderParams(headers.get("content-type"));
    if (depth === 0) {
      rootHeaders = headers;
      rootParams = params;
    }

    if (depth < 50 && contentType.startsWith("multipart/") && params.get("boundary")) {
      return splitMultipart(body, params.get("boundary")!).flatMap((segment) =>
        collect(segment, depth + 1),
      );
    }

    if (depth < 50 && (contentType === "message/rfc822" || contentType === "message/global")) {
      const inner = collect(decodeTransferEncoding(body, headers), depth + 1);
      const outerId = normalizeCid(headers.get("content-id"));
      const outerLocation = headers.get("content-location")?.trim();
      if (inner.length === 1) {
        if (outerId && !inner[0].contentId) inner[0].contentId = outerId;
        if (outerLocation && !inner[0].contentLocation) inner[0].contentLocation = outerLocation;
      }
      return inner;
    }

    const contentId = normalizeCid(headers.get("content-id"));
    const contentLocation = headers.get("content-location")?.trim();
    const part: MimePart = {
      headers,
      contentType,
      params,
      bytes: decodeTransferEncoding(body, headers),
      ...(contentId ? { contentId } : {}),
      ...(contentLocation ? { contentLocation } : {}),
    };
    return [part];
  };

  return {
    rootHeaders: rootHeaders ?? new Map(),
    rootParams: rootParams ?? new Map(),
    parts: collect(bytes, 0),
  };
}

function effectiveMime(part: MimePart): string {
  let guessed: string | undefined;
  if (part.contentLocation) {
    const path = part.contentLocation.split(/[?#]/)[0];
    const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
    guessed = EXTENSION_MIMES[ext];
  }
  const declared = part.contentType;
  // a missing or generic declared type loses to the Content-Location extension
  if (
    guessed &&
    (!declared || declared === "application/octet-stream" || declared === "text/plain")
  ) {
    return guessed;
  }
  if (declared && declared !== "application/octet-stream") return declared;
  return guessed ?? declared ?? "application/octet-stream";
}

function isHtmlPart(part: MimePart): boolean {
  return HTML_MIMES.has(effectiveMime(part));
}

function findMainPart(parsed: ParsedMhtml): MimePart | undefined {
  const startId = normalizeCid(parsed.rootParams.get("start"));
  if (startId) {
    const byStart = parsed.parts.find(
      (part) =>
        part.contentId !== undefined &&
        (normalizeCid(part.contentId) === startId ||
          decodeUriSafe(normalizeCid(part.contentId) ?? "") === decodeUriSafe(startId)),
    );
    if (byStart) return byStart;
  }
  const snapshotLocation =
    parsed.rootHeaders.get("snapshot-content-location")?.trim() ??
    parsed.rootHeaders.get("content-location")?.trim();
  if (snapshotLocation) {
    const byLocation = parsed.parts.find(
      (part) => part.contentLocation?.trim() === snapshotLocation,
    );
    if (byLocation) return byLocation;
  }
  return parsed.parts.find(isHtmlPart);
}

function decodeTextBytes(bytes: Uint8Array, charset: string | undefined): string {
  if (charset) {
    try {
      return new TextDecoder(charset.trim()).decode(bytes);
    } catch {
      // fall through to UTF-8
    }
  }
  return new TextDecoder().decode(bytes);
}

function decodeTextPart(part: MimePart): string {
  return decodeTextBytes(part.bytes, part.params.get("charset"));
}

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (full, entity: string) => {
    if (entity.startsWith("#x")) {
      const code = Number.parseInt(entity.slice(2), 16);
      try {
        return String.fromCodePoint(code);
      } catch {
        return full;
      }
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      try {
        return String.fromCodePoint(code);
      } catch {
        return full;
      }
    }
    switch (entity) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      case "apos":
        return "'";
      default:
        return full;
    }
  });
}

function escapeAttrValue(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
}

function resolveUrl(ref: string, base?: string): string | undefined {
  try {
    return base ? new URL(ref, base).href : new URL(ref).href;
  } catch {
    return undefined;
  }
}

function partBaseUrl(part: MimePart, fallback?: string): string | undefined {
  if (part.contentLocation) return resolveUrl(part.contentLocation, fallback) ?? fallback;
  return fallback;
}

function buildIndex(parts: MimePart[], main: MimePart, baseUrl?: string): ResourceIndex {
  const byCid = new Map<string, MimePart>();
  const byLocation = new Map<string, MimePart>();
  const addLocation = (key: string | undefined, part: MimePart) => {
    if (key && !byLocation.has(key)) byLocation.set(key, part);
  };
  for (const part of parts) {
    if (part === main) continue;
    if (part.contentId) {
      for (const key of [part.contentId, decodeUriSafe(part.contentId)]) {
        if (!byCid.has(key)) byCid.set(key, part);
      }
    }
    if (part.contentLocation) {
      const location = part.contentLocation.trim();
      addLocation(location, part);
      addLocation(decodeUriSafe(location), part);
      const resolved = resolveUrl(location, baseUrl);
      addLocation(resolved, part);
      addLocation(resolved?.split("#")[0], part);
      addLocation(decodeUriSafe(resolved ?? ""), part);
    }
  }
  return { byCid, byLocation };
}

function findResource(
  refRaw: string,
  baseUrl: string | undefined,
  index: ResourceIndex,
): MimePart | undefined {
  const ref = decodeEntities(refRaw).trim();
  if (!ref || /^(?:data|javascript|about|blob):/i.test(ref)) return undefined;

  const cidMatch = /^(?:cid|mid):(.+)$/i.exec(ref);
  if (cidMatch) {
    const id =
      normalizeCid(decodeUriSafe(cidMatch[1].split(/[?#]/)[0].trim())) ?? cidMatch[1].trim();
    return index.byCid.get(id) ?? index.byCid.get(decodeUriSafe(id));
  }

  const withoutFragment = ref.split("#")[0];
  const resolved = resolveUrl(ref, baseUrl);
  const candidates = [
    ref,
    withoutFragment,
    decodeUriSafe(ref),
    resolved,
    resolved?.split("#")[0],
    resolved ? decodeUriSafe(resolved) : undefined,
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const part = index.byLocation.get(candidate);
    if (part) return part;
  }
  return undefined;
}

const ATTR_PATTERN = /([^\s"'`=<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`>]+)))?/g;
const TAG_ATTRS_PATTERN = String.raw`((?:[^>"']|"[^"]*"|'[^']*')*)`;

function parseAttributes(attrs: string): Map<string, string> {
  const result = new Map<string, string>();
  const pattern = new RegExp(ATTR_PATTERN.source, "g");
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(attrs)) !== null) {
    const name = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4];
    if (value !== undefined && !result.has(name)) result.set(name, value);
  }
  return result;
}

function setAttribute(tag: string, name: string, value: string): string {
  const pattern = new RegExp(
    String.raw`(\s${name}\s*=\s*)("[^"]*"|'[^']*'|[^\s"'` + "`" + String.raw`>]+)`,
    "i",
  );
  return tag.replace(pattern, `$1"${value.replaceAll('"', "&quot;")}"`);
}

function removeAttribute(attrs: string, name: string): string {
  const pattern = new RegExp(
    String.raw`\s+${name}(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'` + "`" + String.raw`>]+))?`,
    "i",
  );
  return attrs.replace(pattern, "");
}

function dataUriForPart(
  part: MimePart,
  fallbackBase: string | undefined,
  index: ResourceIndex,
  active: Set<MimePart>,
): string {
  const mime = effectiveMime(part);
  if (HTML_MIMES.has(mime) && !active.has(part)) {
    const nextActive = new Set(active);
    nextActive.add(part);
    const processed = processHtml(
      decodeTextPart(part),
      partBaseUrl(part, fallbackBase),
      index,
      nextActive,
    );
    return `data:${mime};base64,${encode(processed).toBase64()}`;
  }
  return `data:${mime};base64,${ownedBytes(part.bytes).toBase64()}`;
}

function processSrcset(
  value: string,
  baseUrl: string | undefined,
  index: ResourceIndex,
  active: Set<MimePart>,
): string {
  const candidates: string[] = [];
  let pos = 0;
  while (pos < value.length) {
    while (pos < value.length && (/\s/.test(value[pos]) || value[pos] === ",")) pos++;
    if (pos >= value.length) break;
    const urlStart = pos;
    while (pos < value.length && !/\s/.test(value[pos])) pos++;
    let url = value.slice(urlStart, pos);
    let descriptors = "";
    const trailingCommas = /,+$/.exec(url);
    if (trailingCommas) {
      url = url.slice(0, -trailingCommas[0].length);
    } else {
      const descriptorStart = pos;
      while (pos < value.length && value[pos] !== ",") pos++;
      descriptors = value.slice(descriptorStart, pos).trim();
      if (pos < value.length) pos++;
    }
    const part = url ? findResource(url, baseUrl, index) : undefined;
    const resolvedUrl = part ? dataUriForPart(part, baseUrl, index, active) : url;
    candidates.push(descriptors ? `${resolvedUrl} ${descriptors}` : resolvedUrl);
  }
  return candidates.join(", ");
}

function processCss(
  css: string,
  baseUrl: string | undefined,
  index: ResourceIndex,
  active: Set<MimePart>,
  allowImports: boolean,
): string {
  let result = css;
  if (allowImports) {
    result = result.replace(
      /@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)|"([^"]*)"|'([^']*)')\s*([^;]*);/gi,
      (
        full,
        dq: string,
        sq: string,
        bare: string,
        quotedDouble: string,
        quotedSingle: string,
        suffix: string,
      ) => {
        const ref = dq || sq || bare || quotedDouble || quotedSingle || "";
        const part = findResource(ref, baseUrl, index);
        if (!part || effectiveMime(part) !== "text/css") return full;
        if (active.has(part)) return "";
        const nextActive = new Set(active);
        nextActive.add(part);
        const inner = processCss(
          decodeTextPart(part),
          partBaseUrl(part, baseUrl),
          index,
          nextActive,
          true,
        );
        const conditions = (suffix ?? "").trim();
        if (!conditions) return inner;
        const conditional = /^(\S+)\s*([\s\S]*)$/.exec(conditions);
        if (conditional && ["media", "supports", "layer"].includes(conditional[1].toLowerCase())) {
          return `@${conditional[1]} ${conditional[2]} {${inner}}`;
        }
        return `@media ${conditions} {${inner}}`;
      },
    );
  }
  result = result.replace(
    /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)/gi,
    (full, dq: string, sq: string, bare: string) => {
      const ref = dq || sq || bare || "";
      const part = findResource(ref, baseUrl, index);
      if (!part) return full;
      return `url("${dataUriForPart(part, baseUrl, index, active)}")`;
    },
  );
  return result;
}

function rewriteAttributeValue(
  tagName: string,
  attrName: string,
  rawValue: string,
  baseUrl: string | undefined,
  index: ResourceIndex,
  active: Set<MimePart>,
): string | undefined {
  switch (attrName) {
    case "src": {
      const part = findResource(rawValue, baseUrl, index);
      return part ? dataUriForPart(part, baseUrl, index, active) : undefined;
    }
    case "poster":
    case "background": {
      const part = findResource(rawValue, baseUrl, index);
      return part ? dataUriForPart(part, baseUrl, index, active) : undefined;
    }
    case "data": {
      if (tagName !== "object") return undefined;
      const part = findResource(rawValue, baseUrl, index);
      return part ? dataUriForPart(part, baseUrl, index, active) : undefined;
    }
    case "href": {
      if (tagName !== "a" && tagName !== "area") return undefined;
      if (!/^(?:cid|mid):/i.test(decodeEntities(rawValue).trim())) return undefined;
      const part = findResource(rawValue, baseUrl, index);
      return part ? dataUriForPart(part, baseUrl, index, active) : undefined;
    }
    case "style":
      return processCss(rawValue, baseUrl, index, active, false);
    case "srcset":
      return processSrcset(rawValue, baseUrl, index, active);
    default:
      return undefined;
  }
}

function processHtml(
  html: string,
  baseUrl: string | undefined,
  index: ResourceIndex,
  active: Set<MimePart>,
): string {
  let result = html;

  result = result.replace(
    new RegExp(String.raw`<link\b${TAG_ATTRS_PATTERN}>`, "gi"),
    (full, attrsRaw: string) => {
      const attrs = parseAttributes(attrsRaw);
      const href = attrs.get("href");
      if (href === undefined) return full;
      const part = findResource(href, baseUrl, index);
      if (!part) return full;
      const relTokens = (attrs.get("rel") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      if (relTokens.includes("stylesheet") && effectiveMime(part) === "text/css") {
        if (active.has(part)) return "";
        const nextActive = new Set(active);
        nextActive.add(part);
        const css = processCss(
          decodeTextPart(part),
          partBaseUrl(part, baseUrl),
          index,
          nextActive,
          true,
        );
        const media = attrs.get("media");
        const title = attrs.get("title");
        const mediaAttr =
          media !== undefined ? ` media="${escapeAttrValue(decodeEntities(media))}"` : "";
        const titleAttr =
          title !== undefined ? ` title="${escapeAttrValue(decodeEntities(title))}"` : "";
        return `<style${mediaAttr}${titleAttr}>${css}</style>`;
      }
      const linkOnlyRels = [
        "canonical",
        "alternate",
        "manifest",
        "preconnect",
        "dns-prefetch",
        "prerender",
        "modulepreload",
        "preload",
        "prefetch",
      ];
      if (
        relTokens.some((rel) => linkOnlyRels.includes(rel)) &&
        !/^(?:cid|mid):/i.test(decodeEntities(href).trim())
      ) {
        return full;
      }
      return setAttribute(full, "href", dataUriForPart(part, baseUrl, index, active));
    },
  );

  result = result.replace(
    new RegExp(String.raw`<script\b${TAG_ATTRS_PATTERN}>([\s\S]*?)<\/script\s*>`, "gi"),
    (full, attrsRaw: string) => {
      const attrs = parseAttributes(attrsRaw);
      const src = attrs.get("src");
      if (src === undefined) return full;
      const part = findResource(src, baseUrl, index);
      if (!part || !JS_MIMES.has(effectiveMime(part))) return full;
      const code = decodeTextPart(part).replaceAll(/<\/script/gi, "<\\/script");
      const keptAttrs = removeAttribute(removeAttribute(attrsRaw, "src"), "integrity");
      return `<script${keptAttrs}>${code}</script>`;
    },
  );

  result = result.replace(
    new RegExp(String.raw`<style\b${TAG_ATTRS_PATTERN}>([\s\S]*?)<\/style\s*>`, "gi"),
    (_full, attrsRaw: string, content: string) =>
      `<style${attrsRaw}>${processCss(content, baseUrl, index, active, true)}</style>`,
  );

  result = result.replace(
    new RegExp(String.raw`<([a-zA-Z][\w:-]*)${TAG_ATTRS_PATTERN}>`, "g"),
    (full, tagNameRaw: string, attrsRaw: string) => {
      const tagName = tagNameRaw.toLowerCase();
      if (tagName === "base" || tagName === "meta") return full;
      const pattern = new RegExp(ATTR_PATTERN.source, "g");
      let built = "";
      let lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(attrsRaw)) !== null) {
        built += attrsRaw.slice(lastIndex, match.index);
        const rawValue = match[2] ?? match[3] ?? match[4];
        const rewritten =
          rawValue === undefined
            ? undefined
            : rewriteAttributeValue(
                tagName,
                match[1].toLowerCase(),
                rawValue,
                baseUrl,
                index,
                active,
              );
        built += rewritten === undefined ? match[0] : `${match[1]}="${rewritten}"`;
        lastIndex = match.index + match[0].length;
      }
      built += attrsRaw.slice(lastIndex);
      return `<${tagNameRaw}${built}>`;
    },
  );

  return result;
}

function extractBaseHref(html: string): string | undefined {
  const match = new RegExp(
    String.raw`<base\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'` + "`" + String.raw`>]+))`,
    "i",
  ).exec(html);
  if (!match) return undefined;
  const href = match[1] ?? match[2] ?? match[3];
  return href ? decodeEntities(href) : undefined;
}

/** Converts the bytes of an MHTML archive into a single self-contained HTML document. */
export function mhtmlToHtml(bytes: Uint8Array): string {
  const parsed = parseMhtml(bytes);
  const main = findMainPart(parsed);
  if (!main) throw new Error("No HTML part found in the MHTML file.");

  const charset = main.params.get("charset");
  let html = decodeTextBytes(main.bytes, charset);

  const snapshotLocation =
    parsed.rootHeaders.get("snapshot-content-location")?.trim() ??
    parsed.rootHeaders.get("content-location")?.trim();
  const mainLocation = main.contentLocation
    ? (resolveUrl(main.contentLocation, snapshotLocation) ?? main.contentLocation)
    : snapshotLocation;
  const baseHref = extractBaseHref(html);
  const baseUrl = (baseHref ? resolveUrl(baseHref, mainLocation) : undefined) ?? mainLocation;

  const index = buildIndex(parsed.parts, main, baseUrl);
  html = processHtml(html, baseUrl, index, new Set([main]));

  if (charset && !/^utf-?8$/i.test(charset.trim())) {
    html = html.replace(/(<meta\b[^>]*\bcharset\s*=\s*["']?)[^"'\s>]+/gi, "$1utf-8");
  }
  return html;
}

class mhtmlHandler implements FormatHandler {
  public readonly name = "mhtml";
  public supportedFormats = [
    Formats.MHTML.builder("mhtml").from(),
    Formats.MHT.builder("mht").from(),
    Formats.HTML.builder("html").to(),
  ];
  public ready = false;

  async init() {
    this.ready = true;
  }

  async doConvert(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    outputFormat: FileFormat,
    ctx?: ConvertContext,
  ): Promise<FileData[]> {
    if (inputFormat.internal !== "mhtml" && inputFormat.internal !== "mht")
      throw new TypeError(`Unsupported input format: ${inputFormat.internal}`);
    if (outputFormat.internal !== "html")
      throw new TypeError(`Unsupported output format: ${outputFormat.internal}`);

    const outputFiles: FileData[] = [];
    for (const inputFile of inputFiles) {
      await ctx?.checkpoint();
      ctx?.log(`Converting ${inputFile.name}...`);
      const html = mhtmlToHtml(inputFile.bytes);
      outputFiles.push({
        name: changeExt(inputFile.name, outputFormat.extension),
        bytes: encode(html),
      });
    }
    return outputFiles;
  }
}

export default mhtmlHandler;
