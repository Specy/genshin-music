# Backlog: app performance

What is left to do from the performance profile of December 2026
(`docs/research/performance-profile.md`). Each item says what it costs today and what a fix would save.
The profile has the measurements; the numbers here are from it.

## Instruments

1. **Trim the samples' silent tails off the main thread.** Every one-shot instrument scans every sample
   of every decoded note for its last audible one (`trimSilentTail`, called from `Instrument.load`),
   synchronously and all at once: about 250 ms of main-thread work per instrument (229 ms of self time
   on desktop, two 255 ms tasks in the Composer's load; the worst Player frame on the phone profile, 216
   ms, is the same callback). Now that concurrent loads of one instrument share a single decode, it runs once per instrument
   rather than once per track. Ways to remove the rest, best first:
   - Trim the shipped sample files once, as an asset change or a build step. The cut is deterministic
     (the –60 dB gate and the 100 ms cosine fade of `trimSilentTail.ts`), so the work disappears and the
     downloads shrink by the 12–30% the file's header quotes per instrument. The runtime trim would stay
     as a no-op guard for samples that are already trimmed.
   - Run the scan in a worker on the channel data, and build the trimmed buffer on the main thread.
   - Trim one buffer at a time and yield between buffers (`scheduler.yield` where it exists), so no single
     task is long.
   - At the least, take `Math.max`/`Math.abs` out of the peak loop.
