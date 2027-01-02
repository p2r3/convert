import { VideoSampleSink, type InputVideoTrack } from "mediabunny";

/** Renders one frame from near the start of the video as a JPEG. */
export async function renderPoster(track: InputVideoTrack) {
  if (!(await track.canDecode())) return undefined;
  const start = await track.getFirstTimestamp();
  const end = await track.computeDuration();
  const time = Math.min(start + 1, (start + end) / 2);
  const sample = await new VideoSampleSink(track).getSample(time);
  if (!sample) return undefined;
  try {
    const canvas = new OffscreenCanvas(sample.displayWidth, sample.displayHeight);
    sample.draw(canvas.getContext("2d")!, 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
    return await blob.bytes();
  } finally {
    sample.close();
  }
}
