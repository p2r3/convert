import { expect, test } from "bun:test";
import { buildNbs, parseNbs, nbsToTable, tableToNbs } from "../../src/handlers/midi/nbslib.js";
import { buildMidi, extractEvents } from "../../src/handlers/midi/midifilelib.js";
import { midiCodecHandler } from "../../src/handlers/midi.ts";
import Formats from "../../src/Formats.js";

// Hand-encode a minimal NBS v5 file following the spec layout, so the
// parser is checked against bytes not produced by our own writer.
function handBuiltNbs(): Uint8Array {
  const bytes: number[] = [];
  const u8 = (v: number) => bytes.push(v & 0xff);
  const u16 = (v: number) => bytes.push(v & 0xff, (v >> 8) & 0xff);
  const i16 = (v: number) => u16(v < 0 ? v + 65536 : v);
  const u32 = (v: number) =>
    bytes.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff);
  const str = (s: string) => {
    u32(s.length);
    for (const ch of s) bytes.push(ch.charCodeAt(0));
  };

  u16(0); // new-format marker
  u8(5); // version
  u8(16); // default instruments
  u16(3); // song length
  u16(2); // song layers
  str("Hand Song");
  str("Author");
  str("");
  str("desc");
  u16(1250); // tempo 12.5 ticks/second
  u8(0); // auto-save
  u8(10);
  u8(4); // time signature
  u32(0);
  u32(0);
  u32(0);
  u32(0);
  u32(0);
  str("");
  u8(0); // loop
  u8(0);
  u16(0);

  // tick 0, layer 0: harp key 45
  u16(1); // tick jump: -1 -> 0
  u16(1); // layer jump: -1 -> 0
  u8(0);
  u8(45);
  u8(90);
  u8(110);
  i16(0);
  // tick 0, layer 1: bass key 40, -30 cents
  u16(1);
  u8(1);
  u8(40);
  u8(100);
  u8(100);
  i16(-30);
  u16(0); // end of tick 0
  // tick 3, layer 0: bell key 50
  u16(3);
  u16(1);
  u8(7);
  u8(50);
  u8(100);
  u8(100);
  i16(60);
  u16(0);
  u16(0); // end of notes

  // layers: (name, lock, volume, panning raw)
  str("Lead");
  u8(0);
  u8(80);
  u8(100);
  str("Bass");
  u8(1);
  u8(50);
  u8(80);

  // one custom instrument
  u8(1);
  str("MySound");
  str("mysound.ogg");
  u8(57);
  u8(1);

  return new Uint8Array(bytes);
}

test("parseNbs reads a hand-built v5 file", () => {
  const song = parseNbs(handBuiltNbs());
  expect(song.header.version).toBe(5);
  expect(song.header.defaultInstruments).toBe(16);
  expect(song.header.songLength).toBe(3);
  expect(song.header.songName).toBe("Hand Song");
  expect(song.header.tempo).toBe(12.5);
  expect(song.notes).toEqual([
    { tick: 0, layer: 0, instrument: 0, key: 45, velocity: 90, panning: 10, pitch: 0 },
    { tick: 0, layer: 1, instrument: 1, key: 40, velocity: 100, panning: 0, pitch: -30 },
    { tick: 3, layer: 0, instrument: 7, key: 50, velocity: 100, panning: 0, pitch: 60 },
  ]);
  expect(song.layers[1]).toEqual({ id: 1, name: "Bass", lock: true, volume: 50, panning: -20 });
  expect(song.instruments[0]).toEqual({
    id: 0,
    name: "MySound",
    file: "mysound.ogg",
    pitch: 57,
    pressKey: true,
  });
});

test("parseNbs rejects truncated input", () => {
  expect(() => parseNbs(new Uint8Array([0, 0, 5]))).toThrow();
});

function notesOf(table: any[]) {
  return table.filter((e) => e.type === "note_on");
}
function programOnTrack(table: any[], track: number) {
  return table.find((e) => e.type === "program_change" && e.track === track)?.program;
}

test("nbsToTable maps instruments to GM programs with octave offsets", () => {
  const table = nbsToTable(handBuiltNbs());
  const notes = notesOf(table);
  // harp: key 45 -> MIDI 66, Orchestral Harp (46), layer vol 80 * vel 90 -> 92
  const harp = notes.find((n) => n.tick === 0 && n.note === 66)!;
  expect(programOnTrack(table, harp.track)).toBe(46);
  expect(harp.velocity).toBe(Math.round(0.9 * 0.8 * 127));
  // bass: key 40 -> 40 + 21 - 24 = 37, Acoustic Bass (32), tick 0, layer vol 50 -> 64
  // (-30 cents rounds to 0 semitones)
  const bass = notes.find((n) => n.tick === 0 && n.note === 37)!;
  expect(programOnTrack(table, bass.track)).toBe(32);
  expect(bass.velocity).toBe(64);
  // bell: key 50 -> 50 + 21 + 24 = 95, Glockenspiel (9), tick 3 -> 360, +60c -> 96
  const bell = notes.find((n) => n.note === 96)!;
  expect(programOnTrack(table, bell.track)).toBe(9);
  expect(bell.tick).toBe(360);

  // header tempo: 12.5 tps -> 187.5 BPM -> 320000 us/beat
  const tempo = table.find((e) => e.type === "meta" && e.metaType === 0x51)!;
  expect(tempo.tempo).toBe(320000);
});

test("nbsToTable sends percussion to the drum channel and customs to piano", () => {
  const bytes = buildNbs({
    header: { defaultInstruments: 16, tempo: 10, songName: "x" },
    notes: [
      { tick: 0, layer: 0, instrument: 2, key: 39, velocity: 100, panning: 0, pitch: 0 },
      { tick: 1, layer: 0, instrument: 16, key: 45, velocity: 100, panning: 0, pitch: 0 },
    ],
    layers: [{ name: "", lock: false, volume: 100, panning: 0 }],
    instruments: [{ name: "Keys", file: "keys.ogg", pitch: 57, pressKey: true }],
  });
  const table = nbsToTable(bytes);
  const notes = notesOf(table);
  const drum = notes.find((n) => n.tick === 0)!;
  expect(drum.channel).toBe(9);
  expect(drum.note).toBe(45); // GM Low Tom (inst 2, folded key 39)
  const custom = notes.find((n) => n.tick === 120)!;
  expect(custom.note).toBe(78); // key 45 + 21 + (57 - 45)
  expect(programOnTrack(table, custom.track)).toBe(0);
});

test("nbsToTable turns Tempo Changer notes into tempo events", () => {
  const bytes = buildNbs({
    header: { defaultInstruments: 16, tempo: 10, songName: "x" },
    notes: [
      { tick: 0, layer: 0, instrument: 0, key: 45, velocity: 100, panning: 0, pitch: 0 },
      { tick: 4, layer: 0, instrument: 16, key: 39, velocity: 100, panning: 0, pitch: 150 },
    ],
    layers: [{ name: "", lock: false, volume: 100, panning: 0 }],
    instruments: [{ name: "Tempo Changer", file: "", pitch: 45, pressKey: true }],
  });
  const table = nbsToTable(bytes);
  expect(notesOf(table)).toHaveLength(1); // the changer itself does not sound
  const tempos = table.filter((e) => e.type === "meta" && e.metaType === 0x51);
  expect(tempos).toHaveLength(2);
  // detune 150 -> 10 tps -> 150 BPM -> 400000 us/beat at tick 4 * 120
  expect(tempos[1].tick).toBe(480);
  expect(tempos[1].tempo).toBe(400000);
});

test("tableToNbs maps GM programs back to NBS instruments", () => {
  const table = [
    {
      track: -1,
      tick: 0,
      type: "header",
      format: 1,
      numTracks: 1,
      division: 480,
      ticksPerBeat: 480,
    },
    { track: 0, tick: 0, type: "meta", metaType: 0x51, tempo: 500000 },
    { track: 0, tick: 0, type: "program_change", channel: 0, program: 32 },
    { track: 0, tick: 0, type: "note_on", channel: 0, note: 36, velocity: 100 },
    { track: 0, tick: 480, type: "note_off", channel: 0, note: 36, velocity: 0 },
    { track: 0, tick: 480, type: "note_on", channel: 9, note: 38, velocity: 127 },
  ];
  const song = parseNbs(tableToNbs(table, "roundtrip"));
  expect(song.header.songName).toBe("roundtrip");
  expect(song.header.tempo).toBe(8); // 120 BPM / 15
  expect(song.notes).toContainEqual(
    expect.objectContaining({ tick: 0, instrument: 1, key: 39, velocity: 79 }),
  );
  const drum = song.notes.find((n) => n.instrument === 3)!;
  expect(drum.tick).toBe(4);
  expect(drum.key).toBe(44); // GM Acoustic Snare folded pitch
});

test("NBS -> MIDI -> NBS preserves vanilla instrument, key and tick", () => {
  const bytes = buildNbs({
    header: { defaultInstruments: 16, tempo: 10, songName: "x" },
    notes: [
      { tick: 0, layer: 0, instrument: 0, key: 45, velocity: 100, panning: 0, pitch: 0 },
      { tick: 2, layer: 1, instrument: 1, key: 39, velocity: 100, panning: 0, pitch: 0 },
      { tick: 2, layer: 0, instrument: 7, key: 45, velocity: 100, panning: 0, pitch: 0 },
      { tick: 5, layer: 0, instrument: 6, key: 50, velocity: 100, panning: 0, pitch: 0 },
    ],
    layers: [
      { name: "A", lock: false, volume: 100, panning: 0 },
      { name: "B", lock: false, volume: 100, panning: 0 },
    ],
    instruments: [],
  });
  const midiTable = extractEvents(buildMidi(nbsToTable(bytes)));
  const back = parseNbs(tableToNbs(midiTable, "x"));
  const got = back.notes
    .map((n) => [n.tick, n.instrument, n.key])
    .toSorted((a, b) => a[0] - b[0] || a[1] - b[1]);
  expect(got).toEqual([
    [0, 0, 45],
    [2, 1, 39],
    [2, 7, 45],
    [5, 6, 50],
  ]);
});

test("real-world NBS file from nbswave parses and converts", async () => {
  // test/resources/test.nbs: demo song from OpenNBS/nbswave (MIT), also
  // used to cross-check counts against the Python pynbs parser.
  const bytes = await Bun.file(`${import.meta.dir}/../resources/test.nbs`).bytes();
  const song = parseNbs(bytes);
  expect(song.header.version).toBe(5);
  expect(song.header.tempo).toBe(20.75);
  expect(song.header.songLayers).toBe(50);
  expect(song.notes).toHaveLength(1121);
  expect(song.instruments[0]?.name).toBe("Firework Blast");
  expect(notesOf(nbsToTable(bytes))).toHaveLength(1121);
});

test("midiCodec handler converts NBS <-> MIDI", async () => {
  const handler = new midiCodecHandler();
  await handler.init();
  const nbsFormat = Formats.NBS.builder("nbs").fromTo();
  const midFormat = Formats.MIDI.builder("mid").lossless().fromTo();

  const [mid] = await handler.doConvert(
    [{ name: "song.nbs", bytes: handBuiltNbs() }],
    nbsFormat,
    midFormat,
  );
  expect(mid.name).toBe("song.mid");
  const events = extractEvents(mid.bytes);
  expect(events.filter((e) => e.type === "note_on")).toHaveLength(3);

  const [nbs] = await handler.doConvert(
    [{ name: "song.mid", bytes: mid.bytes }],
    midFormat,
    nbsFormat,
  );
  expect(nbs.name).toBe("song.nbs");
  const back = parseNbs(nbs.bytes);
  expect(back.notes).toHaveLength(3);
  expect(back.header.tempo).toBe(12.5);
});
