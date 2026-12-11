/**
 * Minimal NBS (Note Block Studio) codec, biased towards MIDI interop.
 *
 * parseNbs(bytes)        -> NBS song object (versions 0-5, layout per pynbs)
 * buildNbs(song)         -> Uint8Array (always written as version 5)
 * nbsToTable(bytes)      -> MIDI event table (see midifilelib.js)
 * tableToNbs(table,name) -> Uint8Array NBS binary
 *
 * Pitch / tempo conventions (matching Open Note Block Studio):
 *  - NBS key 0 = A0, 87 = C8, so the untransposed MIDI note is key + 21.
 *  - 4 NBS ticks = 1 quarter note. MIDI here uses 480 ticks/quarter, i.e.
 *    1 NBS tick = 120 MIDI ticks, and header tempo (ticks/second) maps to
 *    BPM = tps * 15.
 *  - Vanilla instruments sound at different octaves in Minecraft (bass is
 *    2 octaves below "harp", bell 2 above, ...). NBS_TO_GM_PROGRAM carries
 *    that octave offset: midiNote = key + 21 - 12 * octave.
 *  - Custom instruments: the sound file's own key (default 45 = F#4) shifts
 *    the played pitch, midiNote = key + 21 + (instrumentPitch - 45), as in
 *    OpenNBS's play_sound(). They have no GM equivalent, so they all map to
 *    Acoustic Grand Piano (program 0).
 *  - Fine pitch (note.pitch, cents) is rounded to the nearest semitone when
 *    going to MIDI; the sub-semitone remainder is dropped because pitch bend
 *    is channel-wide and would corrupt simultaneous notes.
 *  - Instruments 2/3/4 (bass drum / snare / click) are percussion and go to
 *    MIDI channel 9 using the GM drum table below, like other NBS tools.
 *  - A custom instrument named "Tempo Changer" (hidden OpenNBS feature) has
 *    its notes turned into tempo meta events (new tps = detune / 15) instead
 *    of sounding, and the reverse mapping creates such notes for tempo
 *    changes in a MIDI file.
 *
 * Instrument maps adapted from the MIT-licensed table by u3002:
 * https://gist.github.com/u3002/cf4daa83bc82b5917fc86fb23815578a
 * (also used by Open Note Block Studio's MIDI import), and the GM drum
 * table from Open Note Block Studio's midi_instruments script.
 */

const TICKS_PER_BEAT = 480;
const NBS_TICKS_PER_BEAT = 4;
export const MIDI_TICKS_PER_NBS_TICK = TICKS_PER_BEAT / NBS_TICKS_PER_BEAT; // 120

const DEFAULT_INSTRUMENT_NAMES = [
  "Harp",
  "Double Bass",
  "Bass Drum",
  "Snare Drum",
  "Click",
  "Guitar",
  "Flute",
  "Bell",
  "Chime",
  "Xylophone",
  "Iron Xylophone",
  "Cow Bell",
  "Didgeridoo",
  "Bit",
  "Banjo",
  "Pling",
];

// NBS instrument id -> [GM program (0-based), octave offset]; program -1 = drums.
// From u3002's "Minecraft Note Block to General MIDI" table.
export const NBS_TO_GM_PROGRAM = [
  [46, 0], // 0 Harp -> Orchestral Harp
  [32, 2], // 1 Double Bass -> Acoustic Bass
  [-1, 0], // 2 Bass Drum -> drum channel
  [-1, 0], // 3 Snare Drum -> drum channel
  [-1, 0], // 4 Click -> drum channel
  [24, 1], // 5 Guitar -> Acoustic Guitar (nylon)
  [73, -1], // 6 Flute -> Flute
  [9, -2], // 7 Bell -> Glockenspiel
  [112, -2], // 8 Chime -> Tinkle Bell
  [13, -2], // 9 Xylophone -> Xylophone
  [11, 0], // 10 Iron Xylophone -> Vibraphone
  [113, -1], // 11 Cow Bell -> Agogo
  [58, 2], // 12 Didgeridoo -> Tuba
  [80, 0], // 13 Bit -> Lead 1 (square)
  [105, 0], // 14 Banjo -> Banjo
  [2, 0], // 15 Pling -> Electric Grand Piano
];

// GM program (0-based) -> [NBS instrument id, octave offset to add to the key].
// First recommendation per program from u3002's reverse table.
export const GM_TO_NBS_PROGRAM = [
  [0, 0], // 0 Acoustic Grand Piano
  [15, 0], // 1 Bright Acoustic Piano
  [15, 0], // 2 Electric Grand Piano
  [15, 0], // 3 Honky-tonk Piano
  [0, 0], // 4 Electric Piano 1
  [0, 0], // 5 Electric Piano 2
  [5, 1], // 6 Harpsichord
  [14, 0], // 7 Clavinet
  [7, -2], // 8 Celesta
  [7, -2], // 9 Glockenspiel
  [7, -2], // 10 Music Box
  [10, 0], // 11 Vibraphone
  [10, 0], // 12 Marimba
  [9, -2], // 13 Xylophone
  [7, -2], // 14 Tubular Bells
  [5, 1], // 15 Dulcimer
  [6, -1], // 16 Drawbar Organ
  [10, 0], // 17 Percussive Organ
  [6, -1], // 18 Rock Organ
  [6, -1], // 19 Church Organ
  [6, -1], // 20 Reed Organ
  [6, -1], // 21 Accordion
  [6, -1], // 22 Harmonica
  [6, -1], // 23 Bandoneon
  [5, 1], // 24 Acoustic Guitar (nylon)
  [5, 1], // 25 Acoustic Guitar (steel)
  [0, 0], // 26 Electric Guitar (jazz)
  [5, 1], // 27 Electric Guitar (clean)
  [1, 2], // 28 Electric Guitar (muted)
  [12, 2], // 29 Overdriven Guitar
  [5, 1], // 30 Distortion Guitar
  [5, 3], // 31 Guitar Harmonics
  [1, 2], // 32 Acoustic Bass
  [1, 2], // 33 Electric Bass (finger)
  [1, 2], // 34 Electric Bass (pick)
  [1, 2], // 35 Fretless Bass
  [5, 1], // 36 Slap Bass 1
  [5, 1], // 37 Slap Bass 2
  [1, 2], // 38 Synth Bass 1
  [15, 0], // 39 Synth Bass 2
  [6, -1], // 40 Violin
  [6, -1], // 41 Viola
  [6, -1], // 42 Cello
  [12, 2], // 43 Contrabass
  [6, -1], // 44 Tremolo Strings
  [1, 2], // 45 Pizzicato Strings
  [0, 0], // 46 Orchestral Harp
  [3, 0], // 47 Timpani
  [6, -1], // 48 String Ensemble 1
  [6, -1], // 49 String Ensemble 2
  [6, -1], // 50 Synth Strings 1
  [6, -1], // 51 Synth Strings 2
  [6, -1], // 52 Choir Aahs
  [6, -1], // 53 Voice Oohs
  [6, -1], // 54 Synth Voice
  [3, 0], // 55 Orchestra Hit
  [6, -1], // 56 Trumpet
  [12, 2], // 57 Trombone
  [12, 2], // 58 Tuba
  [12, 2], // 59 Muted Trumpet
  [6, -1], // 60 French Horn
  [6, -1], // 61 Brass Section
  [6, -1], // 62 Synth Brass 1
  [6, -1], // 63 Synth Brass 2
  [6, -1], // 64 Soprano Sax
  [6, -1], // 65 Alto Sax
  [6, -1], // 66 Tenor Sax
  [6, -1], // 67 Baritone Sax
  [6, -1], // 68 Oboe
  [6, -1], // 69 English Horn
  [6, -1], // 70 Bassoon
  [6, -1], // 71 Clarinet
  [6, -1], // 72 Piccolo
  [6, -1], // 73 Flute
  [6, -1], // 74 Recorder
  [6, -1], // 75 Pan Flute
  [6, -1], // 76 Blown Bottle
  [6, -1], // 77 Shakuhachi
  [6, -1], // 78 Whistle
  [6, -1], // 79 Ocarina
  [13, 0], // 80 Lead 1 (square)
  [6, -1], // 81 Lead 2 (sawtooth)
  [6, -1], // 82 Lead 3 (calliope)
  [6, -1], // 83 Lead 4 (chiff)
  [5, 1], // 84 Lead 5 (charang)
  [6, -1], // 85 Lead 6 (voice)
  [6, -1], // 86 Lead 7 (fifths)
  [1, 2], // 87 Lead 8 (bass + lead)
  [7, -2], // 88 Pad 1 (new age)
  [6, -1], // 89 Pad 2 (warm)
  [6, -1], // 90 Pad 3 (polysynth)
  [6, -1], // 91 Pad 4 (choir)
  [6, -1], // 92 Pad 5 (bowed)
  [6, -1], // 93 Pad 6 (metallic)
  [6, -1], // 94 Pad 7 (halo)
  [8, -2], // 95 Pad 8 (sweep)
  [8, -2], // 96 FX 1 (rain)
  [6, -1], // 97 FX 2 (soundtrack)
  [8, -2], // 98 FX 3 (crystal)
  [5, 1], // 99 FX 4 (atmosphere)
  [15, 0], // 100 FX 5 (brightness)
  [6, -1], // 101 FX 6 (goblins)
  [6, -1], // 102 FX 7 (echoes)
  [5, 1], // 103 FX 8 (sci-fi)
  [14, 0], // 104 Sitar
  [14, 0], // 105 Banjo
  [14, 0], // 106 Shamisen
  [5, 1], // 107 Koto
  [10, 0], // 108 Kalimba
  [6, -1], // 109 Bag pipe
  [6, -1], // 110 Fiddle
  [6, -1], // 111 Shanai
  [8, -2], // 112 Tinkle Bell
  [11, -1], // 113 Agogo
  [10, 0], // 114 Steel Drums
  [9, -2], // 115 Woodblock
  [2, 0], // 116 Taiko Drum
  [2, 0], // 117 Melodic Tom
  [2, 0], // 118 Synth Drum
  [3, 0], // 119 Reverse Cymbal
  [4, 1], // 120 Guitar Fret Noise
  [6, -1], // 121 Breath Noise
  [8, -2], // 122 Seashore
  [6, 1], // 123 Bird Tweet
  [7, 2], // 124 Telephone Ring
  [2, 0], // 125 Helicopter
  [3, 0], // 126 Applause
  [3, 0], // 127 Gunshot
];

// GM drum note -> [NBS instrument id, raw pitch value] (Open Note Block Studio).
// Raw values are folded into the playable 33-57 key range on use.
const GM_DRUMS = [
  [24, 13, 39], // Cutting Noise(SFX)
  [25, 3, 8], // Snare Roll
  [26, 4, 25], // Finger Snap
  [27, 3, 18], // High Q
  [28, 3, 27], // Slap
  [29, 4, 16], // Scratch Push
  [30, 4, 13], // Scratch Pull
  [31, 4, 9], // Sticks
  [32, 4, 6], // Square Click
  [33, 4, 2], // Metronome Click
  [34, 8, 17], // Metronome Bell
  [35, 2, 10], // Bass Drum 2
  [36, 2, 6], // Bass Drum 1
  [37, 4, 6], // Side Stick
  [38, 3, 8], // Snare Drum 1
  [39, 4, 6], // Hand Clap
  [40, 3, 4], // Snare Drum 2
  [41, 2, 6], // Low Tom 2
  [42, 3, 22], // Closed Hi-hat
  [43, 2, 13], // Low Tom 1
  [44, 3, 22], // Pedal Hi-hat
  [45, 2, 15], // Mid Tom 2
  [46, 3, 18], // Open Hi-hat
  [47, 2, 20], // Mid Tom 1
  [48, 2, 23], // High Tom 2
  [49, 3, 17], // Crash Cymbal 1
  [50, 2, 23], // High Tom 1
  [51, 3, 24], // Ride Cymbal 1
  [52, 3, 8], // Chinese Cymbal
  [53, 3, 13], // Ride Bell
  [54, 4, 18], // Tambourine
  [55, 3, 18], // Splash Cymbal
  [56, 11, 5], // Cowbell
  [57, 3, 13], // Crash Cymbal 2
  [58, 4, 2], // Vibraslap
  [59, 3, 13], // Ride Cymbal 2
  [60, 4, 9], // High Bongo
  [61, 4, 2], // Low Bongo
  [62, 4, 8], // Mute High Conga
  [63, 2, 22], // Open High Conga
  [64, 2, 15], // Low Conga
  [65, 3, 13], // High Timbale
  [66, 3, 8], // Low Timbale
  [67, 9, 12], // High Agogo
  [68, 9, 5], // Low Agogo
  [69, 4, 20], // Cabasa
  [70, 4, 23], // Maracas
  [71, 6, 34], // Short Whistle
  [72, 6, 33], // Long Whistle
  [73, 4, 17], // Short Guiro
  [74, 4, 11], // Long Guiro
  [75, 4, 18], // Claves
  [76, 4, 10], // High Wood Block
  [77, 4, 5], // Low Wood Block
  [78, 12, 25], // Mute Cuica
  [79, 12, 26], // Open Cuica
  [80, 4, 16], // Mute Triangle
  [81, 8, 19], // Open Triangle
  [82, 3, 22], // Shaker
  [83, 8, 6], // Jingle Bell
  [84, 8, 15], // Bell Tree
  [85, 4, 21], // Castanets
  [86, 2, 14], // Mute Surdo
  [87, 2, 7], // Open Surdo
];

const FALLBACK_DRUM_NOTE = { 2: 36, 3: 38, 4: 42 };

function foldDrumKey(value) {
  let key = value;
  while (key < 33) key += 12;
  while (key > 57) key -= 12;
  return key;
}

let drumReverseMap = null;
/** NBS percussion (instrument 2/3/4, key) -> GM drum note. First match wins. */
function drumNoteFor(instrument, key) {
  if (!drumReverseMap) {
    drumReverseMap = new Map();
    for (const [gmNote, inst, pitch] of GM_DRUMS) {
      const k = `${inst}:${foldDrumKey(pitch)}`;
      if (!drumReverseMap.has(k)) drumReverseMap.set(k, gmNote);
    }
  }
  return drumReverseMap.get(`${instrument}:${key}`) ?? FALLBACK_DRUM_NOTE[instrument] ?? 42;
}

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

// Strings in NBS are length-prefixed Windows-1252.
const CP1252_SPECIALS = {
  0x20ac: 0x80,
  0x201a: 0x82,
  0x0192: 0x83,
  0x201e: 0x84,
  0x2026: 0x85,
  0x2020: 0x86,
  0x2021: 0x87,
  0x02c6: 0x88,
  0x2030: 0x89,
  0x0160: 0x8a,
  0x2039: 0x8b,
  0x0152: 0x8c,
  0x017d: 0x8e,
  0x2018: 0x91,
  0x2019: 0x92,
  0x201c: 0x93,
  0x201d: 0x94,
  0x2022: 0x95,
  0x2013: 0x96,
  0x2014: 0x97,
  0x02dc: 0x98,
  0x2122: 0x99,
  0x0161: 0x9a,
  0x203a: 0x9b,
  0x0153: 0x9c,
  0x017e: 0x9e,
  0x0178: 0x9f,
};

function decodeString(bytes) {
  try {
    return new TextDecoder("windows-1252").decode(bytes);
  } catch {
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return s;
  }
}

function encodeString(str) {
  const out = new Uint8Array(str.length);
  let n = 0;
  for (const ch of str) {
    const cp = ch.codePointAt(0) ?? 0x3f;
    if (cp < 0x80) out[n++] = cp;
    else if (CP1252_SPECIALS[cp] !== undefined) out[n++] = CP1252_SPECIALS[cp];
    else if (cp <= 0xff) out[n++] = cp;
    else out[n++] = 0x3f; // '?'
  }
  return out.subarray(0, n);
}

class Reader {
  constructor(bytes) {
    this.bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    this.view = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength);
    this.pos = 0;
  }

  need(n) {
    if (this.pos + n > this.bytes.length)
      throw new Error("Invalid NBS file: unexpected end of file");
  }

  u8() {
    this.need(1);
    return this.view.getUint8(this.pos++);
  }

  u16() {
    this.need(2);
    const v = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }

  i16() {
    this.need(2);
    const v = this.view.getInt16(this.pos, true);
    this.pos += 2;
    return v;
  }

  u32() {
    this.need(4);
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }

  string() {
    const len = this.u32();
    this.need(len);
    const s = decodeString(this.bytes.subarray(this.pos, this.pos + len));
    this.pos += len;
    return s;
  }

  remaining() {
    return this.bytes.length - this.pos;
  }
}

/**
 * Parse an NBS file (versions 0-5; newer files use the v5 layout here).
 * @param {Uint8Array} bytes
 * @returns {{header: object, notes: Array, layers: Array, instruments: Array}}
 */
export function parseNbs(bytes) {
  const r = new Reader(bytes);
  const firstShort = r.u16();
  let version, defaultInstruments, songLength;
  if (firstShort === 0) {
    version = r.u8();
    defaultInstruments = version > 0 ? r.u8() : 10;
    songLength = 0;
  } else {
    version = 0;
    defaultInstruments = 10;
    songLength = firstShort;
  }
  if (version >= 3) songLength = r.u16();
  const songLayers = r.u16();
  const header = {
    version,
    defaultInstruments,
    songLength,
    songLayers,
    songName: r.string(),
    songAuthor: r.string(),
    originalAuthor: r.string(),
    description: r.string(),
    tempo: r.u16() / 100,
    autoSave: r.u8() === 1,
    autoSaveDuration: r.u8(),
    timeSignature: r.u8(),
    minutesSpent: r.u32(),
    leftClicks: r.u32(),
    rightClicks: r.u32(),
    blocksAdded: r.u32(),
    blocksRemoved: r.u32(),
    songOrigin: r.string(),
    loop: version >= 4 ? r.u8() === 1 : false,
    maxLoopCount: version >= 4 ? r.u8() : 0,
    loopStart: version >= 4 ? r.u16() : 0,
  };

  const notes = [];
  let tick = -1;
  for (;;) {
    const tickJump = r.u16();
    if (tickJump === 0) break;
    tick += tickJump;
    let layer = -1;
    for (;;) {
      const layerJump = r.u16();
      if (layerJump === 0) break;
      layer += layerJump;
      const instrument = r.u8();
      const key = r.u8();
      const velocity = version >= 4 ? r.u8() : 100;
      const panning = version >= 4 ? r.u8() - 100 : 0;
      const pitch = version >= 4 ? r.i16() : 0;
      notes.push({ tick, layer, instrument, key, velocity, panning, pitch });
    }
  }

  const layers = [];
  for (let i = 0; i < songLayers; i++) {
    const name = r.string();
    const lock = version >= 4 ? r.u8() === 1 : false;
    const volume = r.u8();
    const panning = version >= 2 ? r.u8() - 100 : 0;
    layers.push({ id: i, name, lock, volume, panning });
  }

  const instruments = [];
  if (r.remaining() > 0) {
    const count = r.u8();
    for (let i = 0; i < count; i++) {
      instruments.push({
        id: i,
        name: r.string(),
        file: r.string(),
        pitch: r.u8(),
        pressKey: r.u8() === 1,
      });
    }
  }

  return { header, notes, layers, instruments };
}

class Writer {
  constructor() {
    this.chunks = [];
    this.length = 0;
  }

  push(bytes) {
    this.chunks.push(bytes);
    this.length += bytes.length;
  }

  u8(v) {
    this.push(new Uint8Array([clamp(Math.round(v), 0, 255)]));
  }

  u16(v) {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, clamp(Math.round(v), 0, 65535), true);
    this.push(b);
  }

  i16(v) {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setInt16(0, clamp(Math.round(v), -32768, 32767), true);
    this.push(b);
  }

  u32(v) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v >>> 0, true);
    this.push(b);
  }

  string(s) {
    const bytes = encodeString(String(s ?? ""));
    this.u32(bytes.length);
    this.push(bytes);
  }

  finish() {
    const out = new Uint8Array(this.length);
    let pos = 0;
    for (const c of this.chunks) {
      out.set(c, pos);
      pos += c.length;
    }
    return out;
  }
}

/**
 * Serialize a song object (as returned by parseNbs) as an NBS version 5 file.
 * @param {{header: object, notes: Array, layers: Array, instruments: Array}} song
 * @returns {Uint8Array}
 */
export function buildNbs(song) {
  const h = song.header ?? {};
  const notes = (song.notes ?? []).toSorted((a, b) => a.tick - b.tick || a.layer - b.layer);
  const layers = song.layers ?? [];
  const instruments = song.instruments ?? [];
  const defaultInstruments = h.defaultInstruments ?? 16;
  const songLength = h.songLength ?? (notes.length ? notes[notes.length - 1].tick : 0);

  const w = new Writer();
  // Header (version 5)
  w.u16(0);
  w.u8(5);
  w.u8(defaultInstruments);
  w.u16(songLength);
  w.u16(h.songLayers ?? layers.length);
  w.string(h.songName ?? "");
  w.string(h.songAuthor ?? "");
  w.string(h.originalAuthor ?? "");
  w.string(h.description ?? "");
  w.u16(Math.round((h.tempo ?? 10) * 100));
  w.u8(h.autoSave ? 1 : 0);
  w.u8(h.autoSaveDuration ?? 10);
  w.u8(h.timeSignature ?? 4);
  w.u32(h.minutesSpent ?? 0);
  w.u32(h.leftClicks ?? 0);
  w.u32(h.rightClicks ?? 0);
  w.u32(h.blocksAdded ?? 0);
  w.u32(h.blocksRemoved ?? 0);
  w.string(h.songOrigin ?? "");
  w.u8(h.loop ? 1 : 0);
  w.u8(h.maxLoopCount ?? 0);
  w.u16(h.loopStart ?? 0);

  // Notes: delta-encoded tick/layer jumps. Jumps over 65535 are split by
  // emitting empty ticks / layer terminators, which readers sum up.
  let currentTick = -1;
  let i = 0;
  while (i < notes.length) {
    const tick = notes[i].tick;
    let gap = tick - currentTick;
    while (gap > 65535) {
      w.u16(65535);
      w.u16(0);
      gap -= 65535;
    }
    w.u16(gap);
    currentTick = tick;
    let currentLayer = -1;
    while (i < notes.length && notes[i].tick === tick) {
      const note = notes[i];
      const lgap = note.layer - currentLayer;
      // (layer gaps within one tick are bounded by the layer count)
      w.u16(lgap);
      currentLayer = note.layer;
      w.u8(note.instrument);
      w.u8(note.key);
      w.u8(note.velocity ?? 100);
      w.u8((note.panning ?? 0) + 100);
      w.i16(note.pitch ?? 0);
      i++;
    }
    w.u16(0); // end of this tick's layers
  }
  w.u16(0); // end of notes

  for (const layer of layers) {
    w.string(layer.name ?? "");
    w.u8(layer.lock ? 1 : 0);
    w.u8(layer.volume ?? 100);
    w.u8((layer.panning ?? 0) + 100);
  }

  w.u8(instruments.length);
  for (const ins of instruments) {
    w.string(ins.name ?? "");
    w.string(ins.file ?? "");
    w.u8(ins.pitch ?? 45);
    w.u8(ins.pressKey === false ? 0 : 1);
  }

  return w.finish();
}

function tempoMeta(tick, tps) {
  if (tps <= 0) tps = 10;
  const bpm = tps * 15;
  return {
    track: 0,
    tick,
    absoluteSec: null,
    type: "meta",
    metaType: 0x51,
    metaName: "Set Tempo",
    tempo: Math.round(60_000_000 / bpm),
    bpm,
  };
}

/**
 * Convert NBS bytes to a MIDI event table for buildMidi().
 * @param {Uint8Array} bytes
 * @returns {Array<Object>}
 */
export function nbsToTable(bytes) {
  const song = parseNbs(bytes);
  const { header, layers, instruments } = song;
  const defaultInstruments = header.defaultInstruments;

  const customInstrument = (id) => {
    const idx = id - defaultInstruments;
    return idx >= 0 && idx < instruments.length ? instruments[idx] : null;
  };
  const isTempoChanger = (id) => customInstrument(id)?.name === "Tempo Changer";

  const tempoChanges = [{ tick: 0, tps: header.tempo || 10 }];
  let soundNotes = [];
  for (const note of song.notes) {
    if (isTempoChanger(note.instrument)) {
      const tps = Math.abs(note.pitch) / 15;
      if (tps > 0) tempoChanges.push({ tick: note.tick * MIDI_TICKS_PER_NBS_TICK, tps });
    } else {
      soundNotes.push(note);
    }
  }
  soundNotes = soundNotes.toSorted((a, b) => a.tick - b.tick || a.layer - b.layer);

  // One (track, channel, program) group per GM program / drum set / custom instrument.
  const groups = new Map();
  const melodicChannels = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];
  let nextChannel = 0;
  const groupFor = (note) => {
    const custom = customInstrument(note.instrument);
    let key, program, name, channel;
    if (!custom && note.instrument >= 2 && note.instrument <= 4) {
      key = "percussion";
      program = -1;
      name = "Percussion";
      channel = 9;
    } else if (custom) {
      key = `custom:${note.instrument}`;
      program = 0;
      name = custom.name || `Instrument ${note.instrument}`;
      channel = null;
    } else {
      const [prog] = NBS_TO_GM_PROGRAM[note.instrument] ?? [0, 0];
      key = `prog:${prog}`;
      program = prog;
      name = DEFAULT_INSTRUMENT_NAMES[note.instrument] ?? `Instrument ${note.instrument}`;
      channel = null;
    }
    if (!groups.has(key)) {
      if (channel === null) {
        channel = melodicChannels[nextChannel % melodicChannels.length];
        nextChannel++;
      }
      groups.set(key, { track: groups.size, channel, program, name, lastPan: null });
    }
    return groups.get(key);
  };

  const events = [];
  for (const note of soundNotes) groupFor(note);

  // Fall back to a single empty track so buildMidi always emits a track.
  if (groups.size === 0) {
    groups.set("empty", { track: 0, channel: 0, program: 0, name: "", lastPan: null });
  }

  events.push({
    track: -1,
    tick: 0,
    absoluteSec: null,
    type: "header",
    format: 1,
    numTracks: groups.size,
    division: TICKS_PER_BEAT,
    ticksPerBeat: TICKS_PER_BEAT,
  });
  for (const [, g] of [...groups.entries()].toSorted((a, b) => a[1].track - b[1].track)) {
    if (g.program >= 0) {
      events.push({
        track: g.track,
        tick: 0,
        absoluteSec: null,
        type: "program_change",
        channel: g.channel,
        program: g.program,
      });
    }
    if (g.name) {
      events.push({
        track: g.track,
        tick: 0,
        absoluteSec: null,
        type: "meta",
        metaType: 0x03,
        metaName: "Track Name",
        text: g.name,
      });
    }
  }
  // Tempo events go on track 0; initial tempo first so a changer at tick 0 wins.
  const sortedTempos = tempoChanges.toSorted((a, b) => a.tick - b.tick);
  for (const tc of sortedTempos) events.push(tempoMeta(tc.tick, tc.tps));

  let maxTick = 0;
  for (const note of soundNotes) {
    const g = groupFor(note);
    const layer = layers[note.layer] ?? { volume: 100, panning: 0 };
    const tick = note.tick * MIDI_TICKS_PER_NBS_TICK;
    const velocity = clamp(
      Math.round(((note.velocity ?? 100) / 100) * ((layer.volume ?? 100) / 100) * 127),
      1,
      127,
    );
    const effPan =
      (layer.panning ?? 0) === 0
        ? (note.panning ?? 0)
        : Math.round(((layer.panning ?? 0) + (note.panning ?? 0)) / 2);
    const panCC = clamp(Math.round(64 + (effPan / 100) * 64), 0, 127);
    if (panCC !== g.lastPan) {
      events.push({
        track: g.track,
        tick,
        absoluteSec: null,
        type: "control_change",
        channel: g.channel,
        controller: 10,
        value: panCC,
      });
      g.lastPan = panCC;
    }

    let midiNote;
    if (g.program === -1) {
      midiNote = drumNoteFor(note.instrument, note.key);
    } else {
      const custom = customInstrument(note.instrument);
      let base = note.key + 21;
      if (custom) base += (custom.pitch ?? 45) - 45;
      else base -= 12 * (NBS_TO_GM_PROGRAM[note.instrument]?.[1] ?? 0);
      base += Math.round((note.pitch ?? 0) / 100);
      midiNote = clamp(base, 0, 127);
    }

    events.push({
      track: g.track,
      tick,
      absoluteSec: null,
      type: "note_on",
      channel: g.channel,
      note: midiNote,
      velocity,
    });
    events.push({
      track: g.track,
      tick: tick + MIDI_TICKS_PER_NBS_TICK,
      absoluteSec: null,
      type: "note_off",
      channel: g.channel,
      note: midiNote,
      velocity: 0,
    });
    if (tick + MIDI_TICKS_PER_NBS_TICK > maxTick) maxTick = tick + MIDI_TICKS_PER_NBS_TICK;
  }

  for (const g of groups.values()) {
    events.push({
      track: g.track,
      tick: maxTick,
      absoluteSec: null,
      type: "end_of_track",
      metaType: 0x2f,
    });
  }

  return events;
}

/**
 * Convert a MIDI event table (see midifilelib.js) to NBS bytes (version 5).
 * @param {Array<Object>} table
 * @param {string} [songName]
 * @returns {Uint8Array}
 */
export function tableToNbs(table, songName = "") {
  const headerEv = table.find((ev) => ev.type === "header");
  const ticksPerBeat = headerEv?.ticksPerBeat || TICKS_PER_BEAT;
  const toNbsTick = (tick) => Math.round((tick * NBS_TICKS_PER_BEAT) / ticksPerBeat);

  const sorted = table.toSorted((a, b) => (a.tick ?? 0) - (b.tick ?? 0));

  // Tempo: first change becomes the header tempo, later changes become
  // "Tempo Changer" notes. Sorted order is stable, so at equal ticks the
  // last tempo event in the table wins, matching playback.
  const tempoEvents = [];
  for (const ev of sorted) {
    const tempo =
      ev.type === "meta" && ev.metaType === 0x51
        ? ev.tempo
        : ev.type === "set_tempo"
          ? ev.tempo
          : null;
    if (tempo) tempoEvents.push({ tick: ev.tick ?? 0, tps: 60_000_000 / tempo / 15 });
  }
  let headerTempo = tempoEvents.length ? tempoEvents[0].tps : 10;
  const tempoChangerNotes = [];
  for (const te of tempoEvents.slice(1)) {
    if (Math.abs(te.tps - headerTempo) < 1e-9 && tempoChangerNotes.length === 0) continue;
    tempoChangerNotes.push({ tick: toNbsTick(te.tick), tps: te.tps });
  }
  const hasTempoChangers = tempoChangerNotes.length > 0;

  const trackNames = new Map();
  for (const ev of sorted) {
    if (ev.type === "meta" && ev.metaType === 0x03 && ev.text) trackNames.set(ev.track, ev.text);
  }

  const layers = [];
  if (hasTempoChangers) layers.push({ name: "TempoChgr", lock: false, volume: 100, panning: 0 });
  const channelLayers = new Map(); // "track:channel" -> [layerIdx, ...]
  const occupied = new Set();
  const layerFor = (channelKey, tick, channel) => {
    let list = channelLayers.get(channelKey);
    if (!list) {
      list = [];
      channelLayers.set(channelKey, list);
    }
    for (const idx of list) {
      if (!occupied.has(`${tick}:${idx}`)) return idx;
    }
    const name = trackNames.get(parseInt(channelKey, 10)) ?? `Channel ${channel + 1}`;
    layers.push({ name, lock: false, volume: 100, panning: 0 });
    const idx = layers.length - 1;
    list.push(idx);
    return idx;
  };

  const drumByNote = new Map(
    GM_DRUMS.map(([gmNote, inst, pitch]) => [gmNote, { inst, pitch: foldDrumKey(pitch) }]),
  );

  const state = new Map(); // "track:channel" -> {program, bendCents, pan}
  const stateFor = (key) => {
    if (!state.has(key)) state.set(key, { program: 0, bendCents: 0, pan: 0 });
    return state.get(key);
  };

  const notes = [];
  for (const ev of sorted) {
    if (ev.channel === undefined) continue;
    const key = `${ev.track}:${ev.channel}`;
    const st = stateFor(key);
    if (ev.type === "program_change") {
      st.program = ev.program ?? 0;
    } else if (ev.type === "pitch_bend") {
      st.bendCents = clamp(Math.round(((ev.value ?? 0) / 8192) * 200), -1200, 1200);
    } else if (ev.type === "control_change" && ev.controller === 10) {
      st.pan = clamp(Math.round((((ev.value ?? 64) - 64) / 64) * 100), -100, 100);
    } else if (ev.type === "note_on" && (ev.velocity ?? 0) > 0) {
      const tick = toNbsTick(ev.tick ?? 0);
      let instrument, nbsKey;
      if (ev.channel === 9) {
        const drum = drumByNote.get(ev.note) ?? { inst: 4, pitch: 45 };
        instrument = drum.inst;
        nbsKey = drum.pitch;
      } else {
        const [inst, octave] = GM_TO_NBS_PROGRAM[clamp(st.program, 0, 127)] ?? [0, 0];
        instrument = inst;
        nbsKey = clamp(ev.note - 21 + 12 * octave, 0, 87);
      }
      const layer = layerFor(key, tick, ev.channel);
      occupied.add(`${tick}:${layer}`);
      notes.push({
        tick,
        layer,
        instrument,
        key: nbsKey,
        velocity: clamp(Math.round(((ev.velocity ?? 100) / 127) * 100), 0, 100),
        panning: st.pan,
        pitch: st.bendCents,
      });
    }
  }

  // Tempo changers are appended last so they take the custom-instrument slot;
  // the writer sorts by tick (stable) before encoding.
  const instruments = [];
  if (hasTempoChangers) {
    instruments.push({ name: "Tempo Changer", file: "", pitch: 45, pressKey: true });
    for (const tc of tempoChangerNotes) {
      notes.push({
        tick: tc.tick,
        layer: 0,
        instrument: 16,
        key: 39,
        velocity: 100,
        panning: 0,
        pitch: clamp(Math.round(tc.tps * 15), -32768, 32767),
      });
    }
  }

  if (layers.length === 0) layers.push({ name: "", lock: false, volume: 100, panning: 0 });

  return buildNbs({
    header: {
      version: 5,
      defaultInstruments: 16,
      songLength: notes.length ? Math.max(...notes.map((n) => n.tick)) : 0,
      songLayers: layers.length,
      songName,
      tempo: clamp(Math.round(headerTempo * 100) / 100, 0.01, 655.35),
      timeSignature: 4,
    },
    notes,
    layers,
    instruments,
  });
}
