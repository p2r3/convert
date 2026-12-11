import { DOMParser, Element } from "@xmldom/xmldom";
import { SVGPathData } from "svg-pathdata";

import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import Formats from "src/Formats.ts";
import { changeExt, decode, encode } from "src/common/index.ts";

type Position = [number, number];
type Matrix = [number, number, number, number, number, number];
type Subpath = { points: Position[]; closed: boolean };

type XmlElement = NonNullable<
  ReturnType<InstanceType<typeof DOMParser>["parseFromString"]>["documentElement"]
>;

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;

const STYLE_ALIASES: Record<string, string> = {
  fillColor: "fill",
  fillOpacity: "fill-opacity",
  fillRule: "fill-rule",
  strokeColor: "stroke",
  strokeOpacity: "stroke-opacity",
  strokeWidth: "stroke-width",
  strokeLinecap: "stroke-linecap",
  strokeLinejoin: "stroke-linejoin",
  strokeDasharray: "stroke-dasharray",
  strokeDashoffset: "stroke-dashoffset",
  strokeMiterlimit: "stroke-miterlimit",
};

const STYLE_ATTRIBUTES = new Set([
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-miterlimit",
  "opacity",
  "color",
  "paint-order",
  "vector-effect",
]);

const PAINT_ATTRIBUTES = [
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-miterlimit",
  "opacity",
  "visibility",
];

const SKIPPED_ELEMENTS = new Set([
  "defs",
  "clippath",
  "mask",
  "symbol",
  "marker",
  "pattern",
  "lineargradient",
  "radialgradient",
  "filter",
  "metadata",
  "title",
  "desc",
  "style",
  "script",
]);

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null;
}

function fmt(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const normalized = Object.is(value, -0) ? 0 : value;
  if (Math.abs(normalized) >= 1e15) return String(normalized);
  return String(Number(normalized.toFixed(10)));
}

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function parseNum(value: string | null | undefined, fallback = 0): number {
  if (value === null || value === undefined) return fallback;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function position(value: unknown): Position | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const x = Number(value[0]);
  const y = Number(value[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [x, y];
}

function visitPositions(value: unknown, visit: (position: Position) => void) {
  if (!Array.isArray(value)) return;
  const point = position(value);
  if (point) {
    visit(point);
    return;
  }
  for (const child of value) visitPositions(child, visit);
}

function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function applyMatrix(matrix: Matrix, point: Position): Position {
  return [
    matrix[0] * point[0] + matrix[2] * point[1] + matrix[4],
    matrix[1] * point[0] + matrix[3] * point[1] + matrix[5],
  ];
}

function parseTransform(value: string | null | undefined): Matrix {
  if (!value) return IDENTITY;
  let result: Matrix = IDENTITY;
  const pattern = /([a-zA-Z]+)\s*\(([^)]*)\)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(value)) !== null) {
    const name = match[1].toLowerCase();
    const args = (match[2].match(NUMBER) ?? []).map(Number);
    let operation: Matrix = IDENTITY;
    if (name === "matrix" && args.length >= 6) {
      operation = [args[0], args[1], args[2], args[3], args[4], args[5]];
    } else if (name === "translate") {
      operation = [1, 0, 0, 1, args[0] ?? 0, args[1] ?? 0];
    } else if (name === "scale") {
      operation = [args[0] ?? 1, 0, 0, args[1] ?? args[0] ?? 1, 0, 0];
    } else if (name === "rotate") {
      const angle = ((args[0] ?? 0) * Math.PI) / 180;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const rotation: Matrix = [cos, sin, -sin, cos, 0, 0];
      if (args.length >= 3) {
        const cx = args[1];
        const cy = args[2];
        operation = multiply(multiply([1, 0, 0, 1, cx, cy], rotation), [1, 0, 0, 1, -cx, -cy]);
      } else operation = rotation;
    } else if (name === "skewx") {
      operation = [1, 0, Math.tan(((args[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
    } else if (name === "skewy") {
      operation = [1, Math.tan(((args[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
    }
    result = multiply(result, operation);
  }
  return result;
}

function styleAttributes(properties: Record<string, unknown> | null | undefined): string[] {
  if (!properties) return [];
  const out: string[] = [];
  for (const [rawName, rawValue] of Object.entries(properties)) {
    if (
      typeof rawValue !== "string" &&
      typeof rawValue !== "number" &&
      typeof rawValue !== "boolean"
    )
      continue;
    const name = STYLE_ALIASES[rawName] ?? rawName;
    if (!STYLE_ATTRIBUTES.has(name)) continue;
    out.push(`${name}="${esc(String(rawValue))}"`);
  }
  return out;
}

function withDefaults(attributes: string[], kind: "point" | "line" | "area"): string[] {
  const names = new Set(attributes.map((attribute) => attribute.slice(0, attribute.indexOf("="))));
  if (kind === "line") {
    if (!names.has("fill")) attributes.push(`fill="none"`);
    if (!names.has("stroke")) attributes.push(`stroke="#000000"`);
    if (!names.has("stroke-width")) attributes.push(`stroke-width="1"`);
  } else if (kind === "area" || kind === "point") {
    if (!names.has("fill")) attributes.push(`fill="#000000"`);
  }
  return attributes;
}

function styleObject(
  properties: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  if (!properties) return {};
  const merged: Record<string, unknown> = {};
  if (isRecord(properties.style)) Object.assign(merged, properties.style);
  Object.assign(merged, properties);
  delete merged.style;
  return merged;
}

function ringCoordinates(ring: Position[]): Position[] {
  const coordinates = ring.map(([x, y]) => [x, y] as Position);
  if (coordinates.length > 0) {
    const first = coordinates[0];
    const last = coordinates[coordinates.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      coordinates.push([first[0], first[1]]);
    }
  }
  return coordinates;
}

function linePath(points: Position[]): string {
  if (points.length === 0) return "";
  return points.map(([x, y], index) => `${index === 0 ? "M" : "L"}${fmt(x)} ${fmt(y)}`).join("");
}

function areaPath(rings: Position[][]): string {
  return rings
    .filter((ring) => ring.length > 0)
    .map((ring) => {
      const points = ringCoordinates(ring);
      const withoutDuplicate = points.length > 1 ? points.slice(0, -1) : points;
      return `${linePath(withoutDuplicate)}Z`;
    })
    .join("");
}

function geometryToSvg(
  geometry: any,
  properties: Record<string, unknown> | null,
  pointRadius: number,
): string[] {
  if (!geometry || typeof geometry.type !== "string") return [];
  const style = styleObject(properties);

  switch (geometry.type) {
    case "GeometryCollection": {
      if (!Array.isArray(geometry.geometries)) return [];
      return geometry.geometries.flatMap((child: any) =>
        geometryToSvg(child, properties, pointRadius),
      );
    }
    case "Point": {
      const point = position(geometry.coordinates);
      if (!point) return [];
      return [
        `<circle cx="${fmt(point[0])}" cy="${fmt(point[1])}" r="${fmt(pointRadius)}" ${withDefaults(styleAttributes(style), "point").join(" ")}/>`,
      ];
    }
    case "MultiPoint": {
      if (!Array.isArray(geometry.coordinates)) return [];
      return geometry.coordinates.flatMap((coordinate: unknown) =>
        geometryToSvg({ type: "Point", coordinates: coordinate }, properties, pointRadius),
      );
    }
    case "LineString": {
      if (!Array.isArray(geometry.coordinates)) return [];
      const points = geometry.coordinates
        .map(position)
        .filter((point: Position | null): point is Position => point !== null);
      if (points.length === 0) return [];
      return [
        `<path d="${linePath(points)}" ${withDefaults(styleAttributes(style), "line").join(" ")}/>`,
      ];
    }
    case "MultiLineString": {
      if (!Array.isArray(geometry.coordinates)) return [];
      const paths = geometry.coordinates
        .filter(Array.isArray)
        .map((coordinates: unknown[]) =>
          coordinates
            .map(position)
            .filter((point: Position | null): point is Position => point !== null),
        )
        .filter((points: Position[]) => points.length > 0)
        .map(linePath)
        .join("");
      if (!paths) return [];
      return [`<path d="${paths}" ${withDefaults(styleAttributes(style), "line").join(" ")}/>`];
    }
    case "Polygon": {
      if (!Array.isArray(geometry.coordinates)) return [];
      const rings = geometry.coordinates
        .filter(Array.isArray)
        .map((ring: unknown[]) =>
          ring.map(position).filter((point: Position | null): point is Position => point !== null),
        )
        .filter((ring: Position[]) => ring.length > 0);
      if (rings.length === 0) return [];
      return [
        `<path d="${areaPath(rings)}" ${withDefaults(styleAttributes(style), "area").join(" ")}/>`,
      ];
    }
    case "MultiPolygon": {
      if (!Array.isArray(geometry.coordinates)) return [];
      const paths = geometry.coordinates
        .filter(Array.isArray)
        .map((polygon: unknown[]) =>
          polygon
            .filter(Array.isArray)
            .map((ring: unknown[]) =>
              ring
                .map(position)
                .filter((point: Position | null): point is Position => point !== null),
            )
            .filter((ring: Position[]) => ring.length > 0),
        )
        .filter((rings: Position[][]) => rings.length > 0)
        .map(areaPath)
        .join("");
      if (!paths) return [];
      return [`<path d="${paths}" ${withDefaults(styleAttributes(style), "area").join(" ")}/>`];
    }
    default:
      return [];
  }
}

function collectFeatures(data: any): any[] | null {
  if (!isRecord(data)) return null;
  if (data.type === "FeatureCollection" && Array.isArray(data.features)) return data.features;
  if (data.type === "Feature") return [data];
  if (typeof data.type === "string") return [{ type: "Feature", properties: {}, geometry: data }];
  if (Array.isArray(data)) return data;
  return null;
}

function geoJsonToSvg(text: string): string {
  let data: any;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`Invalid GeoJSON: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
  const features = collectFeatures(data);
  if (!features)
    throw new Error("Invalid GeoJSON: expected a FeatureCollection, Feature or Geometry.");

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const include = ([x, y]: Position) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const feature of features) {
    const geometry = feature?.type === "Feature" ? feature.geometry : feature;
    if (!geometry) continue;
    visitPositions(geometry.coordinates, include);
    if (geometry.type === "GeometryCollection" && Array.isArray(geometry.geometries)) {
      for (const child of geometry.geometries) visitPositions(child?.coordinates, include);
    }
  }
  if (
    !Number.isFinite(minX) ||
    !Number.isFinite(minY) ||
    !Number.isFinite(maxX) ||
    !Number.isFinite(maxY)
  ) {
    minX = 0;
    minY = 0;
    maxX = 100;
    maxY = 100;
  }
  if (maxX === minX) {
    minX -= 1;
    maxX += 1;
  }
  if (maxY === minY) {
    minY -= 1;
    maxY += 1;
  }
  const width = maxX - minX;
  const height = maxY - minY;
  const radius = Math.max(width, height) / 100;

  const body = features.flatMap((feature) => {
    if (!feature) return [];
    if (feature.type === "Feature") {
      return geometryToSvg(feature.geometry, feature.properties, radius);
    }
    return geometryToSvg(feature, {}, radius);
  });

  const lines = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(width)}" height="${fmt(height)}" viewBox="${fmt(minX)} ${fmt(minY)} ${fmt(width)} ${fmt(height)}">`,
    ...body.map((element) => `  ${element}`),
    `</svg>`,
  ];
  return `${lines.join("\n")}\n`;
}

function isHidden(el: XmlElement): boolean {
  const style = parseStyle(el);
  const display = el.getAttribute("display") ?? style.display;
  const visibility = el.getAttribute("visibility") ?? style.visibility;
  return display === "none" || visibility === "hidden";
}

function parseStyle(el: XmlElement): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = el.getAttribute("style");
  if (!raw) return out;
  for (const declaration of raw.split(";")) {
    const colon = declaration.indexOf(":");
    if (colon === -1) continue;
    const key = declaration.slice(0, colon).trim();
    const value = declaration.slice(colon + 1).trim();
    if (key) out[key] = value;
  }
  return out;
}

function attribute(
  el: XmlElement,
  name: string,
  style: Record<string, string>,
): string | undefined {
  const direct = el.getAttribute(name);
  if (direct !== null && direct !== "") return direct;
  const fromStyle = style[name];
  if (fromStyle !== undefined && fromStyle !== "") return fromStyle;
  return undefined;
}

function inheritPaint(el: XmlElement, parent: Record<string, string>): Record<string, string> {
  const next = { ...parent };
  const style = parseStyle(el);
  for (const name of PAINT_ATTRIBUTES) {
    const value = attribute(el, name, style);
    if (value !== undefined && value !== "inherit") next[name] = value;
  }
  return next;
}

function childElements(el: XmlElement): XmlElement[] {
  const out: XmlElement[] = [];
  for (let i = 0; i < el.childNodes.length; i++) {
    const node = el.childNodes.item(i);
    if (node instanceof Element) out.push(node);
  }
  return out;
}

function localName(el: XmlElement): string {
  const tag = el.tagName ?? "";
  const colon = tag.indexOf(":");
  return colon === -1 ? tag : tag.slice(colon + 1);
}

function findFirst(el: XmlElement, name: string): XmlElement | undefined {
  if (localName(el).toLowerCase() === name.toLowerCase()) return el;
  for (const child of childElements(el)) {
    const found = findFirst(child, name);
    if (found) return found;
  }
  return undefined;
}

function cubicPoint(p0: Position, p1: Position, p2: Position, p3: Position, t: number): Position {
  const mt = 1 - t;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * t;
  const c = 3 * mt * t * t;
  const d = t * t * t;
  return [
    a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
    a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
  ];
}

function distance(a: Position, b: Position): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

function pathToSubpaths(d: string, matrix: Matrix): Subpath[] {
  const path = new SVGPathData(d).toAbs().normalizeST().qtToC().aToC().normalizeHVZ(false);
  const subpaths: Subpath[] = [];
  let points: Position[] = [];
  let closed = false;
  let started = false;

  const finish = () => {
    if (started && points.length > 0) subpaths.push({ points, closed });
    points = [];
    closed = false;
    started = false;
  };

  for (const command of path.commands) {
    if (command.type === SVGPathData.MOVE_TO) {
      finish();
      points = [applyMatrix(matrix, [command.x, command.y])];
      started = true;
    } else if (command.type === SVGPathData.LINE_TO) {
      if (!started) {
        points = [];
        started = true;
      }
      points.push(applyMatrix(matrix, [command.x, command.y]));
    } else if (command.type === SVGPathData.CURVE_TO) {
      if (!started || points.length === 0) {
        started = true;
        points = [];
      }
      const start = points.at(-1) ?? applyMatrix(matrix, [0, 0]);
      const control1 = applyMatrix(matrix, [command.x1, command.y1]);
      const control2 = applyMatrix(matrix, [command.x2, command.y2]);
      const end = applyMatrix(matrix, [command.x, command.y]);
      const length =
        distance(start, control1) + distance(control1, control2) + distance(control2, end);
      const steps = Math.max(4, Math.min(128, Math.ceil(length / 4)));
      for (let step = 1; step <= steps; step++) {
        points.push(cubicPoint(start, control1, control2, end, step / steps));
      }
    } else if (command.type === SVGPathData.CLOSE_PATH) {
      closed = true;
      finish();
    }
  }
  finish();
  return subpaths;
}

function circleSubpath(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  matrix: Matrix,
): Subpath | null {
  if (!(rx > 0) || !(ry > 0)) return null;
  const points: Position[] = [];
  const steps = 64;
  for (let i = 0; i < steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    points.push(applyMatrix(matrix, [cx + rx * Math.cos(angle), cy + ry * Math.sin(angle)]));
  }
  return { points, closed: true };
}

function rectPath(
  x: number,
  y: number,
  width: number,
  height: number,
  rx: number,
  ry: number,
): string {
  if (!(width > 0) || !(height > 0)) return "";
  const cornerX = Math.min(Math.max(rx, 0), width / 2);
  const cornerY = Math.min(Math.max(ry, 0), height / 2);
  if (cornerX === 0 || cornerY === 0) {
    return `M${x} ${y}h${width}v${height}h${-width}Z`;
  }
  const arc = (dx: number, dy: number) => `a${cornerX} ${cornerY} 0 0 1 ${dx} ${dy}`;
  return (
    `M${x + cornerX} ${y}h${width - 2 * cornerX}${arc(cornerX, cornerY)}` +
    `v${height - 2 * cornerY}${arc(-cornerX, cornerY)}` +
    `h${2 * cornerX - width}${arc(-cornerX, -cornerY)}` +
    `v${2 * cornerY - height}${arc(cornerX, -cornerY)}Z`
  );
}

function pointsAttribute(value: string | null | undefined): Position[] {
  if (!value) return [];
  const numbers = (value.match(NUMBER) ?? []).map(Number);
  const points: Position[] = [];
  for (let i = 0; i + 1 < numbers.length; i += 2) {
    if (Number.isFinite(numbers[i]) && Number.isFinite(numbers[i + 1])) {
      points.push([numbers[i], numbers[i + 1]]);
    }
  }
  return points;
}

function shapeToSubpaths(el: XmlElement, tag: string, matrix: Matrix): Subpath[] {
  const style = parseStyle(el);
  const n = (name: string) => parseNum(attribute(el, name, style), 0);
  if (tag === "path") {
    const d = attribute(el, "d", style);
    return d ? pathToSubpaths(d, matrix) : [];
  }
  if (tag === "rect") {
    const d = rectPath(
      n("x"),
      n("y"),
      n("width"),
      n("height"),
      n("rx") || n("ry"),
      n("ry") || n("rx"),
    );
    return d ? pathToSubpaths(d, matrix) : [];
  }
  if (tag === "circle") {
    const circle = circleSubpath(n("cx"), n("cy"), n("r"), n("r"), matrix);
    return circle ? [circle] : [];
  }
  if (tag === "ellipse") {
    const ellipse = circleSubpath(n("cx"), n("cy"), n("rx"), n("ry"), matrix);
    return ellipse ? [ellipse] : [];
  }
  if (tag === "line") {
    return [
      {
        points: [applyMatrix(matrix, [n("x1"), n("y1")]), applyMatrix(matrix, [n("x2"), n("y2")])],
        closed: false,
      },
    ];
  }
  if (tag === "polyline" || tag === "polygon") {
    const points = pointsAttribute(attribute(el, "points", style)).map((point) =>
      applyMatrix(matrix, point),
    );
    return points.length > 0 ? [{ points, closed: tag === "polygon" }] : [];
  }
  return [];
}

function pointInRing(point: Position, ring: Position[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (
      yi > point[1] !== yj > point[1] &&
      point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi
    ) {
      inside = !inside;
    }
  }
  return inside;
}

function ringArea(ring: Position[]): number {
  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    area += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return Math.abs(area / 2);
}

function closedRingsGeometry(rings: Position[][]): any {
  const sorted = [...rings]
    .filter((ring) => ring.length >= 3)
    .toSorted((a, b) => ringArea(b) - ringArea(a));
  const polygons: { outer: Position[]; holes: Position[][] }[] = [];
  for (const ring of sorted) {
    const container = polygons.find((polygon) => pointInRing(ring[0], polygon.outer));
    if (container) container.holes.push(ring);
    else polygons.push({ outer: ring, holes: [] });
  }
  const coordinates = polygons.map((polygon) => [
    ringCoordinates(polygon.outer),
    ...polygon.holes.map(ringCoordinates),
  ]);
  return coordinates.length === 1
    ? { type: "Polygon", coordinates: coordinates[0] }
    : { type: "MultiPolygon", coordinates };
}

function subpathsToGeometry(subpaths: Subpath[]): any {
  const valid = subpaths.filter((subpath) => subpath.points.length > 0);
  if (valid.length === 0) return null;
  const closed = valid.filter((subpath) => subpath.closed && subpath.points.length >= 3);
  const open = valid.filter((subpath) => !closed.includes(subpath));

  if (valid.length === 1) {
    const subpath = valid[0];
    if (subpath.closed && subpath.points.length >= 3) {
      return closedRingsGeometry([subpath.points]);
    }
    if (subpath.points.length === 1) {
      return { type: "Point", coordinates: subpath.points[0] };
    }
    return { type: "LineString", coordinates: subpath.points };
  }

  if (open.length === 0) return closedRingsGeometry(valid.map((subpath) => subpath.points));
  if (closed.length === 0) {
    return { type: "MultiLineString", coordinates: valid.map((subpath) => subpath.points) };
  }
  return {
    type: "GeometryCollection",
    geometries: valid.map((subpath) => {
      if (subpath.closed && subpath.points.length >= 3) {
        return closedRingsGeometry([subpath.points]);
      }
      if (subpath.points.length === 1) return { type: "Point", coordinates: subpath.points[0] };
      return { type: "LineString", coordinates: subpath.points };
    }),
  };
}

function collectSvgFeatures(
  el: XmlElement,
  matrix: Matrix,
  inherited: Record<string, string>,
  features: any[],
) {
  if (isHidden(el)) return;
  const style = inheritPaint(el, inherited);
  const here = multiply(matrix, parseTransform(el.getAttribute("transform")));
  for (const child of childElements(el)) {
    const tag = localName(child).toLowerCase();
    if (SKIPPED_ELEMENTS.has(tag)) continue;
    if (isHidden(child)) continue;
    const childStyle = inheritPaint(child, style);
    const childMatrix = multiply(here, parseTransform(child.getAttribute("transform")));
    if (tag === "g" || tag === "svg" || tag === "a" || tag === "switch") {
      collectSvgFeatures(child, here, style, features);
      continue;
    }
    const subpaths = shapeToSubpaths(child, tag, childMatrix);
    const geometry = subpathsToGeometry(subpaths);
    if (!geometry) continue;
    const properties: Record<string, string> = { ...childStyle };
    const id = child.getAttribute("id");
    if (id) properties.id = id;
    const className = child.getAttribute("class");
    if (className) properties.class = className;
    features.push({ type: "Feature", properties, geometry });
  }
}

function svgToGeoJson(text: string): string {
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  if (!doc.documentElement) throw new Error("Not an SVG image: invalid XML.");
  const svg = findFirst(doc.documentElement, "svg");
  if (!svg) throw new Error("Not an SVG image: missing <svg> root element.");

  const features: any[] = [];
  collectSvgFeatures(svg, IDENTITY, {}, features);
  return `${JSON.stringify({ type: "FeatureCollection", features }, null, 2)}\n`;
}

class geoJsonHandler implements FormatHandler {
  public readonly name: FormatHandler["name"] = "geoJson";
  public supportedFormats = [
    Formats.SVG.builder("svg").fromTo(),
    Formats.GEOJSON.builder("geojson").fromTo(),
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
    return inputFiles.map((inputFile) => {
      const text = decode(inputFile.bytes);
      let converted: string;
      if (inputFormat.internal === "svg" && outputFormat.internal === "geojson") {
        converted = svgToGeoJson(text);
      } else if (inputFormat.internal === "geojson" && outputFormat.internal === "svg") {
        converted = geoJsonToSvg(text);
      } else {
        throw new TypeError(
          `Unsupported conversion: ${inputFormat.internal} -> ${outputFormat.internal}`,
        );
      }
      return {
        name: changeExt(inputFile.name, outputFormat.extension),
        bytes: encode(converted),
      };
    });
  }
}

export { geoJsonHandler };
export default geoJsonHandler;
