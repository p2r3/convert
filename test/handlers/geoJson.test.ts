import { expect, test } from "bun:test";
import Formats from "../../src/Formats.ts";
import geoJsonHandler from "../../src/handlers/geoJson.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const svgFormat = Formats.SVG.builder("svg").fromTo();
const geoJsonFormat = Formats.GEOJSON.builder("geojson").fromTo();

test("geojson polygon converts to an svg path with a fitted viewBox", async () => {
  const handler = new geoJsonHandler();
  const input = JSON.stringify({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { fill: "#ff0000", stroke: "#000000" },
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [10, 20],
              [30, 20],
              [30, 40],
              [10, 40],
              [10, 20],
            ],
          ],
        },
      },
    ],
  });
  const [output] = await handler.doConvert(
    [{ name: "map.geojson", bytes: encoder.encode(input) }],
    geoJsonFormat,
    svgFormat,
  );
  const svg = decoder.decode(output.bytes);
  expect(output.name).toBe("map.svg");
  expect(svg).toContain('viewBox="10 20 20 20"');
  expect(svg).toContain('d="M10 20L30 20L30 40L10 40Z"');
  expect(svg).toContain('fill="#ff0000"');
  expect(svg).toContain('stroke="#000000"');
});

test("svg path converts to a geojson polygon and keeps styles", async () => {
  const handler = new geoJsonHandler();
  const input = `<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0 L10 0 L10 10 L0 10 Z" fill="#00ff00"/></svg>`;
  const [output] = await handler.doConvert(
    [{ name: "map.svg", bytes: encoder.encode(input) }],
    svgFormat,
    geoJsonFormat,
  );
  const geojson = JSON.parse(decoder.decode(output.bytes));
  expect(output.name).toBe("map.geojson");
  expect(geojson.type).toBe("FeatureCollection");
  expect(geojson.features).toHaveLength(1);
  expect(geojson.features[0].properties.fill).toBe("#00ff00");
  expect(geojson.features[0].geometry).toEqual({
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
        [0, 0],
      ],
    ],
  });
});

test("svg basic shapes become line and area geometries", async () => {
  const handler = new geoJsonHandler();
  const input = `<svg xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="0" x2="5" y2="5"/><rect x="10" y="10" width="4" height="2"/><circle cx="3" cy="4" r="2"/></svg>`;
  const [output] = await handler.doConvert(
    [{ name: "shapes.svg", bytes: encoder.encode(input) }],
    svgFormat,
    geoJsonFormat,
  );
  const geojson = JSON.parse(decoder.decode(output.bytes));
  expect(geojson.features.map((feature: any) => feature.geometry.type)).toEqual([
    "LineString",
    "Polygon",
    "Polygon",
  ]);
});

test("geojson lines and points are rendered as paths and circles", async () => {
  const handler = new geoJsonHandler();
  const input = JSON.stringify({
    type: "GeometryCollection",
    geometries: [
      {
        type: "LineString",
        coordinates: [
          [0, 0],
          [4, 4],
        ],
      },
      { type: "Point", coordinates: [2, 3] },
    ],
  });
  const [output] = await handler.doConvert(
    [{ name: "geometry.geojson", bytes: encoder.encode(input) }],
    geoJsonFormat,
    svgFormat,
  );
  const svg = decoder.decode(output.bytes);
  expect(svg).toContain("<path");
  expect(svg).toContain('fill="none"');
  expect(svg).toContain("<circle");
  expect(svg).toContain('viewBox="0 0 4 4"');
});
