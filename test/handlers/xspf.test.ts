import { expect, test } from "bun:test";
import Formats from "../../src/Formats.ts";
import xspfHandler from "../../src/handlers/xspf.ts";

async function convert(xml: string) {
  const [output] = await new xspfHandler().doConvert(
    [{ name: "mix.xspf", bytes: new TextEncoder().encode(xml) }],
    Formats.XSPF.builder("xspf").from(),
    Formats.JSPF.builder("jspf").to(),
  );
  expect(output.name).toBe("mix.jspf");
  return JSON.parse(new TextDecoder().decode(output.bytes));
}

const playlist = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>
  <playlist version="1" xmlns="http://xspf.org/ns/0/">${body}</playlist>`;

test("converts every playlist and track field", async () => {
  const result = await convert(
    playlist(`
      <title>Mix</title>
      <creator>Jane</creator>
      <annotation>Notes</annotation>
      <info>http://example.com/info</info>
      <location>http://example.com/mix.xspf</location>
      <identifier>urn:mix</identifier>
      <image>http://example.com/mix.png</image>
      <date>2005-01-08T17:10:47-05:00</date>
      <license>http://example.com/license</license>
      <attribution>
        <identifier>urn:older</identifier>
        <location>http://example.com/old.xspf</location>
        <identifier>urn:oldest</identifier>
      </attribution>
      <link rel="http://example.com/rel">http://example.com/link</link>
      <meta rel="http://example.com/key">value</meta>
      <trackList>
        <track>
          <location>http://example.com/1.ogg</location>
          <location>http://example.com/1.mp3</location>
          <identifier>urn:track</identifier>
          <title>Song</title>
          <creator>Band</creator>
          <annotation>Good one</annotation>
          <info>http://example.com/song</info>
          <image>http://example.com/song.png</image>
          <album>Album</album>
          <trackNum>3</trackNum>
          <duration>185000</duration>
          <link rel="http://example.com/rel">http://example.com/a</link>
          <link rel="http://example.com/rel">http://example.com/b</link>
          <meta rel="http://example.com/key">track value</meta>
        </track>
      </trackList>`),
  );

  expect(result).toEqual({
    playlist: {
      title: "Mix",
      creator: "Jane",
      annotation: "Notes",
      info: "http://example.com/info",
      location: "http://example.com/mix.xspf",
      identifier: "urn:mix",
      image: "http://example.com/mix.png",
      date: "2005-01-08T17:10:47-05:00",
      license: "http://example.com/license",
      attribution: [
        { identifier: "urn:older" },
        { location: "http://example.com/old.xspf" },
        { identifier: "urn:oldest" },
      ],
      link: [{ "http://example.com/rel": "http://example.com/link" }],
      meta: [{ "http://example.com/key": "value" }],
      track: [
        {
          location: ["http://example.com/1.ogg", "http://example.com/1.mp3"],
          identifier: ["urn:track"],
          title: "Song",
          creator: "Band",
          annotation: "Good one",
          info: "http://example.com/song",
          image: "http://example.com/song.png",
          album: "Album",
          trackNum: 3,
          duration: 185000,
          link: [
            { "http://example.com/rel": "http://example.com/a" },
            { "http://example.com/rel": "http://example.com/b" },
          ],
          meta: [{ "http://example.com/key": "track value" }],
        },
      ],
    },
  });
});

test("an empty track list becomes an empty array, and missing fields are left out", async () => {
  expect(await convert(playlist("<trackList/>"))).toEqual({ playlist: { track: [] } });
});

test("a single location is still an array, and track order is kept", async () => {
  const { playlist: result } = await convert(
    playlist(`<trackList>
      <track><location>b.mp3</location></track>
      <track><location>a.mp3</location></track>
    </trackList>`),
  );
  expect(result.track).toEqual([{ location: ["b.mp3"] }, { location: ["a.mp3"] }]);
});

test("unescapes text, trims URIs and numbers, and drops invalid numbers", async () => {
  const { playlist: result } = await convert(
    playlist(`<title>Rock &amp; <![CDATA[<Roll>]]> é</title><trackList><track>
      <location>
        My%20Song.mp3?a=1&amp;b=2
      </location>
      <trackNum> 7 </trackNum>
      <duration>3:05</duration>
    </track></trackList>`),
  );
  expect(result.title).toBe("Rock & <Roll> é");
  expect(result.track).toEqual([{ location: ["My%20Song.mp3?a=1&b=2"], trackNum: 7 }]);
});

test("groups extensions by application and keeps their XML", async () => {
  const { playlist: result } = await convert(
    playlist(`
      <extension application="http://example.com/app">
        <app:item xmlns:app="http://example.com/ns" id="1">one<app:sub/></app:item>
      </extension>
      <extension application="http://example.com/app">two</extension>
      <trackList/>`),
  );
  expect(result.extension).toEqual({
    "http://example.com/app": [
      {
        _tag: "app:item",
        "xmlns:app": "http://example.com/ns",
        id: "1",
        _children: ["one", { _tag: "app:sub", _children: [] }],
      },
      "two",
    ],
  });
});

test("handles prefixed and missing namespaces, and ignores foreign elements", async () => {
  const expected = { playlist: { title: "Mix", track: [{ title: "Song" }] } };
  expect(
    await convert(`<x:playlist version="1" xmlns:x="http://xspf.org/ns/0/" xmlns:o="urn:other">
      <o:title>Wrong</o:title><x:title>Mix</x:title>
      <x:trackList><x:track><x:title>Song</x:title></x:track></x:trackList>
    </x:playlist>`),
  ).toEqual(expected);
  expect(
    await convert(`<playlist version="1"><title>Mix</title>
      <trackList><track><title>Song</title></track></trackList></playlist>`),
  ).toEqual(expected);
});

test("rejects other XML and malformed files", async () => {
  await expect(convert("<html/>")).rejects.toThrow("Not an XSPF playlist");
  await expect(convert(`<playlist xmlns="urn:other"/>`)).rejects.toThrow("Not an XSPF playlist");
  await expect(convert("<playlist><title>Mix</playlist>")).rejects.toThrow();
  await expect(convert("not xml")).rejects.toThrow();
});
