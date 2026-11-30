/**
 * AudioWorkletProcessor loaded via chrome.runtime.getURL("worklet.js").
 * - Downsamples browser AudioContext audio (e.g., 48 kHz stereo) to
 *   16,000 Hz mono little-endian Int16 PCM in exact 512-sample (32 ms) chunks
 *   using continuous fractional linear interpolation.
 * - Client-side RMS silence gate (~352 ms hang-time) pauses PCM transmission
 *   during extended silence or paused video while guaranteeing Silero VAD
 *   receives full trailing silence to close utterances cleanly.
 */
class Pcm16kDownsamplerProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.targetRate = opts.targetSampleRate || 16000;
    this.chunkSamples = opts.chunkSamples || 512;
    this.rmsThreshold = typeof opts.rmsThreshold === "number" ? opts.rmsThreshold : 0.0025;
    // 11 * 32 ms = 352 ms hang-time (> Silero VAD 288 ms trailing silence flush)
    this.hangChunks = typeof opts.hangChunks === "number" ? opts.hangChunks : 11;

    this.ratio = sampleRate / this.targetRate;
    this.phase = 0;
    this.prevSample = 0;
    this.outBuf = new Int16Array(this.chunkSamples);
    this.outIdx = 0;
    this.chunkSumSq = 0;
    this.silentChunkCount = this.hangChunks; // Start gated until audio arrives
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) {
      return true;
    }

    const ch0 = input[0];
    const ch1 = input.length > 1 ? input[1] : null;
    const frameCount = ch0.length;
    if (frameCount === 0) {
      return true;
    }

    // Mix down to mono float32
    const mono = new Float32Array(frameCount);
    if (ch1) {
      for (let i = 0; i < frameCount; i++) {
        mono[i] = 0.5 * (ch0[i] + ch1[i]);
      }
    } else {
      mono.set(ch0);
    }

    // Continuous fractional linear interpolation across render quanta
    let pos = this.phase;
    while (pos < frameCount) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = idx === 0 ? this.prevSample : mono[idx - 1];
      const s1 = mono[idx];
      const interpolated = s0 + (s1 - s0) * frac;
      const clamped = Math.max(-1, Math.min(1, interpolated));

      this.chunkSumSq += clamped * clamped;
      this.outBuf[this.outIdx++] =
        clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);

      if (this.outIdx >= this.chunkSamples) {
        const rms = Math.sqrt(this.chunkSumSq / this.chunkSamples);
        this.chunkSumSq = 0;
        this.outIdx = 0;

        if (rms >= this.rmsThreshold) {
          this.silentChunkCount = 0;
          const chunkCopy = this.outBuf.buffer.slice(0);
          this.port.postMessage(chunkCopy, [chunkCopy]);
        } else if (this.silentChunkCount < this.hangChunks) {
          // Transmit trailing silence hang-time so Silero VAD closes active speech cleanly
          this.silentChunkCount += 1;
          const chunkCopy = this.outBuf.buffer.slice(0);
          this.port.postMessage(chunkCopy, [chunkCopy]);
        }
      }

      pos += this.ratio;
    }

    this.phase = pos - frameCount;
    this.prevSample = mono[frameCount - 1];
    return true;
  }
}

registerProcessor("pcm16k-downsampler", Pcm16kDownsamplerProcessor);
