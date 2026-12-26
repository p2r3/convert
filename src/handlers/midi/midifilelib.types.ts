export interface BaseEvent {
  track: number;
  tick: number;
  absoluteSec: number | null;
  type: string;
}

export interface HeaderEvent extends BaseEvent {
  type: "header";
  format: number;
  numTracks: number;
  division: number;
  // Can be nullable. Intentional? Check extractEvents.
  ticksPerBeat: number | null;
}

export interface BaseMetaEvent extends BaseEvent {
  // Usually it's "meta". However, EndOfTrackMetaEvent just has to reassign this, which makes narrowing difficult. So, "meta" is explicitly typed for every other meta event.
  // It's better to check if metaType exists when determining if an event is meta 🙃 (...if that is just SO important... Maybe.)
  type: string;
  metaType: number;
  metaName: string;
}

export interface TimeSignatureMetaEvent extends BaseMetaEvent {
  type: "meta";
  metaName: "Time Signature";
  metaType: 0x58;
  numerator: number;
  denominator: number;
  metronome: number;
  thirtySeconds: number;
}

export interface KeySignatureMetaEvent extends BaseMetaEvent {
  type: "meta";
  metaName: "Key Signature";
  metaType: 0x59;
  key: string;
}

export interface EndOfTrackMetaEvent extends BaseEvent {
  type: "end_of_track";
  metaType: 0x2f;
  metaName: "End of Track";
}

export interface SetTempoMetaEvent extends BaseMetaEvent {
  type: "meta";
  metaType: 0x51;
  metaName: "Set Tempo";
  tempo: number;
  bpm: number;
}

export interface CatchAllTextMetaEvent extends BaseMetaEvent {
  type: "meta";
  metaType: 0x01 | 0x02 | 0x03 | 0x04 | 0x05 | 0x06 | 0x07 | 0x08 | 0x09;
  metaName:
    | "Sequence Nnumber"
    | "Text"
    | "Copyright"
    | "Track Name"
    | "Instrument Name"
    | "Lyric"
    | "Marker"
    | "Cue Point"
    | "Program Name"
    | "Device Name";
  text: string;
}

export interface SysExEvent {
  type: "sysex";
  data: string;
}

export interface CatchAllMetaEvent extends BaseMetaEvent {
  type: "meta";
  metaType: number;
  metaName: string;
  raw: number[];
}

export type MetaEventUnion =
  | CatchAllTextMetaEvent
  | CatchAllMetaEvent
  | TimeSignatureMetaEvent
  | EndOfTrackMetaEvent
  | SetTempoMetaEvent
  | KeySignatureMetaEvent;

export interface BaseChannelEvent extends BaseEvent {
  // type: string;
  track: number;
  channel: number;
}

export interface NoteEvent extends BaseChannelEvent {
  type: "note_off" | "note_on";
  note: number;
  noteName: string;
  velocity: number;
}

export interface AftertouchEvent extends BaseChannelEvent {
  type: "aftertouch";
  note: number;
  noteName: string;
  pressure: number;
}

export interface ControlChangeEvent extends BaseChannelEvent {
  type: "control_change";
  controller: number;
  controllerName?: string;
  value: number;
}

export interface ProgramChangeEvent extends BaseChannelEvent {
  type: "program_change";
  program: number;
  programName?: string;
}

export interface ChannelPressureEvent extends BaseChannelEvent {
  type: "channel_pressure";
  pressure: number;
}

export interface PitchBendEvent extends BaseChannelEvent {
  type: "pitch_bend";
  value: number;
  semitones: number;
}

export interface UnknownEvent extends BaseChannelEvent {
  type: "unknown";
  raw: string;
}

export type ChannelEventUnion =
  | NoteEvent
  | AftertouchEvent
  | ControlChangeEvent
  | ProgramChangeEvent
  | ChannelPressureEvent
  | PitchBendEvent
  | UnknownEvent;

export type EventUnion = HeaderEvent | MetaEventUnion | SysExEvent | ChannelEventUnion;

export type EventTable = Array<EventUnion>;
